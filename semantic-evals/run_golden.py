"""Independent, deterministic semantic oracle; never run on target app evidence.

The compiler gets one synthetic input on stdin, not the expected outputs. Only
the evaluator opens the expected data after the compiler process has exited.
This is process/data separation, not an OS security sandbox for untrusted code.
"""
import argparse
from collections import Counter
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time

from owlrl import DeductiveClosure, OWLRL_Semantics
from rdflib import Graph
from rdflib.util import from_n3

ROOT = Path(__file__).resolve().parents[1]
FIXTURES = ROOT / "semantic-evals" / "fixtures"
QUERIES = {"inventory", "navigation", "requirements-without-semantic-assertions"}


def checksum(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def rows_equal(actual, expected):
    """SPARQL result order is immaterial; duplicate rows are not."""
    def bag(rows):
        return Counter(json.dumps(row, sort_keys=True, ensure_ascii=False) for row in rows)
    return bag(actual) == bag(expected)


def graph_metrics(actual, expected):
    """Exact asserted triple set, rather than substring or serialization matching."""
    missing, extra = expected - actual, actual - expected
    tp = len(actual & expected)
    return {
        "expected": len(expected), "actual": len(actual), "matched": tp,
        "missing": len(missing), "unexpected": len(extra),
        "precision": tp / len(actual) if actual else float(not expected),
        "recall": tp / len(expected) if expected else 1.0,
        "equal": not missing and not extra,
        # These are synthetic fixtures exclusively. Bound report size.
        "missingSample": sorted(" ".join(term.n3() for term in triple) for triple in missing)[:8],
        "unexpectedSample": sorted(" ".join(term.n3() for term in triple) for triple in extra)[:8],
    }


def clean_environment():
    return {key: os.environ[key] for key in (
        "PATH", "SYSTEMROOT", "WINDIR", "LANG", "LC_ALL", "TMPDIR", "TEMP", "TMP"
    ) if key in os.environ} | {"PYTHONDONTWRITEBYTECODE": "1", "PYTHONHASHSEED": "0"}


def create_candidate(directory):
    """Stage only the production runtime. Never copy goldens to its directory."""
    directory = Path(directory)
    (directory / "semantic-engine").mkdir()
    for name in ("compiler.py", "cli.py"):
        shutil.copy2(ROOT / "semantic-engine" / name, directory / "semantic-engine" / name)
    for relative in ("core/quality.ttl", "schemas/evidence-v1.schema.json",
                     "shapes/evidence.shacl.ttl", "queries/inventory.rq",
                     "queries/navigation.rq", "queries/requirements-without-semantic-assertions.rq"):
        destination = directory / "ontology" / relative
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(ROOT / "ontology" / relative, destination)
    return directory / "semantic-engine" / "cli.py"


def run_candidate(candidate, payload):
    return subprocess.run(
        [sys.executable, "-B", str(candidate)], input=payload, capture_output=True,
        cwd=candidate.parent.parent, env=clean_environment(), timeout=30, check=False,
    )


def check(condition, name, checks, **details):
    checks.append({"id": name, "passed": bool(condition), **details})


def positive_checks(result, expected, case, checks):
    actual = Graph().parse(data=result["turtle"], format="turtle")
    check(result["status"] == "validated", "validated-status", checks)
    check(result["assertedTripleCount"] == len(actual), "triple-count-reconciles", checks)
    # Every positive fixture must have an exact oracle, including an empty graph.
    golden = Graph().parse(case / "expected.nt", format="nt")
    metrics = graph_metrics(set(actual), set(golden))
    check(metrics["equal"], "exact-asserted-graph", checks, metrics=metrics)
    for category, present in (("required_triples", True), ("forbidden_triples", False)):
        for index, terms in enumerate(expected.get(category, [])):
            triple = tuple(from_n3(term) for term in terms)
            check((triple in actual) == present, f"{category}:{index}", checks)
    # Compare actual production query outputs, NOT a reimplementation of them.
    query_oracle = expected["production_queries"]
    check(set(query_oracle) == QUERIES and set(result["queries"]) == QUERIES,
          "production-query-contract", checks)
    for name in sorted(QUERIES):
        observed = result["queries"].get(name, [])
        reference = query_oracle[name]
        check(rows_equal(observed, reference), f"production:{name}", checks,
              expectedRows=len(reference), actualRows=len(observed))
    # Independently formulated read-only competency questions exercise the graph
    # returned by the production compiler. The fixed production queries above
    # separately verify that its own OWL RL and query pipeline works.
    inferred = actual + Graph().parse(ROOT / "ontology/core/quality.ttl", format="turtle")
    DeductiveClosure(OWLRL_Semantics).expand(inferred)
    seen = set()
    for question in expected["competency_questions"]:
        question_id, query = question["id"], question["query"]
        if question_id in seen:
            raise ValueError("Duplicate competency question identifier")
        seen.add(question_id)
        # Trusted checked-in oracle queries, not arbitrary input from apps/agents.
        if re.search(r"\bSERVICE\b|\bFROM\s+(?:NAMED\s+)?<", query, re.I):
            raise ValueError("External dataset/service access is not allowed")
        scope = question.get("scope", "inferred")
        if scope not in {"inferred", "asserted"}:
            raise ValueError("Unsupported query scope")
        query_result = (inferred if scope == "inferred" else actual).query(query)
        if query_result.type != "SELECT":
            raise ValueError("Competency questions must return SELECT rows")
        observed = [{str(key): value.n3() for key, value in row.asdict().items()}
                    for row in query_result]
        reference = question["rows"]
        check(rows_equal(observed, reference), f"competency:{question_id}", checks,
              scope=scope, expectedRows=len(reference), actualRows=len(observed),
              **({"expectedSample": reference[:5], "actualSample": observed[:5]}
                 if not rows_equal(observed, reference) else {}))
    check(bool(seen), "competency-questions-present", checks)


def evaluate(case, candidate):
    checks = []
    started = time.monotonic()
    record = {"id": str(case.relative_to(FIXTURES)), "checks": checks,
              "inputSha256": checksum(case / "evidence.json")}
    try:
        payload = (case / "evidence.json").read_bytes()
        outcome = run_candidate(candidate, payload)
        # Freeze candidate result before opening expected answers.
        record["candidateOutputSha256"] = hashlib.sha256(outcome.stdout).hexdigest()
        expected_file = case / "expected.json"
        expected = json.loads(expected_file.read_text())
        record["oracleSha256"] = checksum(expected_file)
        if "error_type" in expected:
            record["kind"] = "negative"
            # Exit code + exact sanitized diagnostic + absence of partial graph
            # distinguish a real rejection from a syntax error or broken import.
            diagnostic = f"Semantic compilation failed ({expected['error_type']})"
            check(outcome.returncode == 1, "rejected-exit-code", checks, actual=outcome.returncode)
            check(outcome.stderr.decode(errors="replace").strip().endswith(diagnostic),
                  "rejected-diagnostic", checks, expected=diagnostic)
            check(not outcome.stdout.strip(), "no-partial-graph", checks)
        else:
            record["kind"] = "positive"
            record["graphOracleSha256"] = checksum(case / "expected.nt")
            check(outcome.returncode == 0, "compile-exit-code", checks, actual=outcome.returncode)
            if outcome.returncode == 0:
                result = json.loads(outcome.stdout)
                evidence = json.loads(payload)
                check(result["recordCount"] == len(evidence["records"]), "record-count", checks)
                check(result["relationshipCount"] == len(evidence["links"]), "relationship-count", checks)
                check(result["omissions"] == evidence["omissions"], "omission-counts", checks)
                canonical_digest = hashlib.sha256(json.dumps(evidence, sort_keys=True,
                    separators=(",", ":"), ensure_ascii=False).encode()).hexdigest()
                check(result["inputDigest"] == canonical_digest, "input-digest", checks)
                positive_checks(result, expected, case, checks)
    except Exception as exc:
        check(False, "evaluation-error", checks, error=f"{type(exc).__name__}: {str(exc)[:500]}")
    record["passed"] = bool(checks) and all(item["passed"] for item in checks)
    record["durationSeconds"] = round(time.monotonic() - started, 3)
    return record


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--report", type=Path, default=ROOT / "semantic-evals/reports/golden.json")
    args = parser.parse_args()
    cases = sorted(path.parent for path in FIXTURES.rglob("evidence.json"))
    expected_dirs = {path.parent for path in FIXTURES.rglob("expected.json")}
    if not cases or set(cases) != expected_dirs:
        print("Missing or unpaired golden fixtures", file=sys.stderr)
        return 1
    with tempfile.TemporaryDirectory(prefix="ql-golden-candidate-") as directory:
        candidate = create_candidate(directory)
        rows = [evaluate(case, candidate) for case in cases]
    checks = [check for case in rows for check in case["checks"]]
    metrics = [c["metrics"] for c in checks if c["id"] == "exact-asserted-graph"]
    positive = sum(case.get("kind") == "positive" for case in rows)
    negative = sum(case.get("kind") == "negative" for case in rows)
    passed = positive > 0 and negative > 0 and all(case["passed"] for case in rows)
    report = {
        "version": 1, "scope": "synthetic-only", "passed": passed,
        "caseCount": len(rows), "positiveCases": positive, "negativeCases": negative,
        "passedCases": sum(case["passed"] for case in rows),
        "assertionCount": len(checks), "passedAssertions": sum(c["passed"] for c in checks),
        "competencyQuestionCount": sum(c["id"].startswith("competency:") for c in checks),
        "assertedTriplesExpected": sum(m["expected"] for m in metrics),
        "assertedTriplesMatched": sum(m["matched"] for m in metrics),
        "assertedTriplesUnexpected": sum(m["unexpected"] for m in metrics),
        "cases": rows,
    }
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n")
    for case in rows:
        print(f"{'PASS' if case['passed'] else 'FAIL'} {case['id']} ({len(case['checks'])} assertions)", file=sys.stderr)
        for item in case["checks"]:
            if not item["passed"]:
                print(f"  {item['id']}: {json.dumps(item, ensure_ascii=False)[:650]}", file=sys.stderr)
    print(json.dumps({k: v for k, v in report.items() if k != "cases"}))
    return 0 if passed else 1


if __name__ == "__main__":
    sys.exit(main())
