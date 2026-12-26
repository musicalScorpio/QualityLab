"""Curated mutation testing for M1's trusted, deterministic semantic compiler.

Every mutant is applied to a disposable, allowlisted copy of the semantic
implementation, its ontology resources and the evaluator's synthetic tests.
The real source and application/holdout directories are never modified or copied.
Unlike M2 agent sandboxing, this is a test-copy boundary, not an OS sandbox.
"""
from __future__ import annotations

import argparse
import ast
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass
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

ROOT = Path(__file__).resolve().parent.parent
TARGET = Path("semantic-engine/compiler.py")
# Exact source matching makes stale mutations fail closed rather than silently
# testing unmodified code when a later implementation changes.
@dataclass(frozen=True)
class Mutation:
    id: str
    description: str
    before: str
    after: str


MUTATIONS = (
    Mutation("schema-bypass", "Skip evidence input schema validation",
             "    Draft202012Validator(schema).validate(document)", "    pass  # mutation: bypass schema"),
    Mutation("duplicate-record", "Accept a repeated record identity",
             '        if record["id"] in records:', '        if False:  # mutation: permit duplicate record'),
    Mutation("requirement-source", "Accept a wrong requirement artifact or pointer category",
             '            if source["artifact"] != "application-model.json" or not source["pointer"].startswith(expected):',
             '            if False:  # mutation: accept wrong requirement source'),
    Mutation("interface-source", "Accept non-manifest interface provenance",
             '        elif source["artifact"] != "application-manifest.json":',
             '        elif False:  # mutation: accept wrong interface source'),
    Mutation("record-pointer-bypass", "Skip exact record source pointer and route validation",
             "        validate_record_pointer(record)", "        pass  # mutation: bypass record pointer validation"),
    Mutation("record-pointer-pattern", "Ignore record source pointer category mismatch",
             "    if not match:", "    if False:  # mutation: accept wrong record source pointer"),
    Mutation("property-direction", "Accept API property direction inconsistent with source evidence",
             '    if kind == "ApiProperty" and match.group(1) != attributes["direction"] + "Schema":',
             "    if False:  # mutation: relax API property source direction"),
    Mutation("route-dot-segment", "Accept interface routes with dot path segments",
             '    if kind in {"Screen", "ApiOperation"} and any(part in {".", ".."} for part in attributes["path"].split("/")):',
             "    if False:  # mutation: allow dot path segments"),
    Mutation("record-provenance", "Drop source provenance from asserted records",
             '        evidence(subject, record["source"])',
             "        pass  # mutation: omit record provenance"),
    Mutation("provenance-pointer", "Replace source JSON pointer with plausible but wrong value",
             '            graph.add((ref, QL[field], text(source[field])))',
             '            graph.add((ref, QL[field], text("/different/pointer" if field == "pointer" else source[field])))'),
    Mutation("provenance-hash", "Replace source SHA-256 with a different valid-looking value",
             '            graph.add((ref, QL[field], text(source[field])))',
             '            graph.add((ref, QL[field], text("0" * 64 if field == "sha256" else source[field])))'),
    Mutation("record-label", "Replace the application-specific record label",
             '        graph.add((subject, RDFS.label, text(record["label"])))',
             '        graph.add((subject, RDFS.label, text("withheld")))'),
    Mutation("record-status", "Lose the distinction between specified, observed and discovered",
             '        graph.add((subject, QL.status, STATUSES[record["status"]]))',
             '        graph.add((subject, QL.status, QL.Specified))'),
    Mutation("project-identity", "Use a fixed project identity in graph nodes",
             '    scope = Namespace(f"urn:qualitylab:project:{document[\'projectId\']}:")',
             '    scope = Namespace("urn:qualitylab:project:fixed:")'),
    Mutation("duplicate-link", "Accept a repeated relationship identifier",
             '        if link["id"] in seen_links:',
             '        if False:  # mutation: permit duplicate link'),
    Mutation("invalid-link-endpoints", "Disable typed relationship endpoint validation",
             '        if not left or not right or (left["kind"], right["kind"]) != LINK_TYPES[link["kind"]]:',
             '        if False:  # mutation: accept invalid endpoints'),
    Mutation("link-source", "Allow relationship provenance from a requirements artifact",
             '        if link["source"]["artifact"] != "application-manifest.json":',
             '        if False:  # mutation: relax relationship source'),
    Mutation("link-pointer-bypass", "Skip all exact relationship source pointer validation",
             "        validate_link_pointer(link, left)", "        pass  # mutation: bypass link pointer validation"),
    Mutation("link-pointer-pattern", "Ignore relationship source pointer category mismatch",
             '    if not re.fullmatch(LINK_POINTERS[link["kind"]], pointer):',
             "    if False:  # mutation: allow wrong relationship pointer category"),
    Mutation("link-pointer-origin", "Allow relationship pointer inconsistent with its originating record",
             '    if link["kind"] in {"describesOperation", "observedFor"} and pointer != left["source"]["pointer"]:',
             "    if False:  # mutation: relax originating record pointer"),
    Mutation("observed-identity", "Disable matching an observed screen to its identity alias",
             '        if link["kind"] == "observedFor" and (left["status"] != "observed"\n'
             '                or left["attributes"]["role"] != right["label"]):',
             '        if False:  # mutation: accept unrelated observed identity'),
    Mutation("navigation-identity", "Permit transitions spanning different identities or non-observed screens",
             '        if link["kind"] == "navigatesTo" and (left["status"] != "observed" or right["status"] != "observed"\n'
             '                or left["attributes"]["role"] != right["attributes"]["role"]):',
             '        if False:  # mutation: relax navigation role and status'),
    Mutation("reverse-edge", "Reverse the direction of a semantic relationship",
             '        graph.add((node(link["from"]), predicate, node(link["to"])))',
             '        graph.add((node(link["to"]), predicate, node(link["from"])))'),
    Mutation("link-provenance", "Drop the evidence source from relationship reification",
             '        evidence(ref, link["source"])',
             "        pass  # mutation: omit relationship provenance"),
    Mutation("shacl-bypass", "Ignore SHACL rejection",
             "    if not conforms:", "    if False:  # mutation: ignore SHACL failure"),
    Mutation("reasoning-bypass", "Suppress OWL RL inference",
             "    DeductiveClosure(OWLRL_Semantics).expand(inferred)",
             "    pass  # mutation: omit inference"),
    Mutation("empty-query-results", "Return successful but empty results for every query",
             "        queries[name] = [{str(key): str(value) for key, value in row.asdict().items()} for row in result]",
             "        queries[name] = []"),
)


# Fixed test commands. No shell execution, no external target, no evaluator
# access to real application projects or the known-defect inventory.
STAGES = (
    ("compiler-unit", ("-m", "unittest", "discover", "-s", "semantic-engine/tests", "-p", "test_*.py")),
    ("independent", ("-m", "unittest", "discover", "-s", "semantic-evals/independent", "-p", "test_*.py")),
    ("golden", ("semantic-evals/run_golden.py",)),
)
IGNORE = shutil.ignore_patterns("__pycache__", "*.pyc", "reports", ".pytest_cache", ".git", ".env*")


def isolated_environment(temp: Path) -> dict[str, str]:
    # Avoid accidentally supplying provider credentials or PYTHONPATH to test
    # subprocesses. Inherit only OS essentials needed for a local interpreter.
    allowed = ("PATH", "LANG", "LC_ALL", "SYSTEMROOT", "WINDIR")
    environment = {key: os.environ[key] for key in allowed if key in os.environ}
    environment.update(HOME=str(temp), TMPDIR=str(temp), PYTHONNOUSERSITE="1",
                       PYTHONDONTWRITEBYTECODE="1", PYTHONHASHSEED="0")
    return environment


def copy_fixture_tree(source: Path, clone: Path) -> None:
    # Refuse symlinks instead of following a possibly unrelated file.
    def reject_symlink(directory: str, names: list[str]) -> set[str]:
        ignored = set(IGNORE(directory, names))
        for name in names:
            if name not in ignored and (Path(directory) / name).is_symlink():
                raise ValueError(f"Symlink in test resources: {name}")
        return ignored

    for name in ("semantic-engine", "ontology", "semantic-evals"):
        path = source / name
        if path.is_symlink() or not path.is_dir():
            raise ValueError(f"Missing or unsafe test resource directory: {name}")
        shutil.copytree(path, clone / name, ignore=reject_symlink)


def apply_mutation(path: Path, mutation: Mutation) -> None:
    original = path.read_text(encoding="utf-8")
    count = original.count(mutation.before)
    if count != 1 or mutation.before == mutation.after:
        raise ValueError(f"Expected exactly one changing source match, found {count}")
    modified = original.replace(mutation.before, mutation.after, 1)
    ast.parse(modified, filename=str(TARGET))
    path.write_text(modified, encoding="utf-8")


def tail(value: str | bytes | None, length: int = 2000) -> str:
    if isinstance(value, bytes):
        value = value.decode("utf-8", errors="replace")
    return (value or "")[-length:]


def execute_stage(stage: tuple[str, tuple[str, ...]], clone: Path, timeout: int) -> dict:
    name, arguments = stage
    start = time.monotonic()
    try:
        proc = subprocess.run([sys.executable, *arguments], cwd=clone,
                              env=isolated_environment(clone), capture_output=True,
                              text=True, timeout=timeout, check=False)
    except subprocess.TimeoutExpired as exc:
        return {"stage": name, "status": "timeout", "seconds": round(time.monotonic() - start, 3),
                "stdoutTail": tail(exc.stdout), "stderrTail": tail(exc.stderr)}
    except (OSError, ValueError) as exc:
        return {"stage": name, "status": "invalid", "error": str(exc),
                "seconds": round(time.monotonic() - start, 3)}

    combined = proc.stdout + "\n" + proc.stderr
    report = None
    # Test collection or process crashes are not counted as successful kills.
    # Each unittest stage must really have run at least one test; loader/import
    # errors can prevent a valid mutation from being exercised at all.
    if proc.returncode < 0 or "unittest.loader._FailedTest" in combined:
        status = "invalid"
    elif name != "golden":
        count = re.search(r"Ran (\d+) tests? in ", combined)
        if not count or int(count.group(1)) == 0:
            status = "invalid"
        elif proc.returncode == 0 and re.search(r"^OK(?:\s|$)", combined, flags=re.M):
            status = "passed"
        elif proc.returncode != 0 and re.search(r"^FAILED \(", combined, flags=re.M):
            status = "failed"
        else:
            status = "invalid"
    else:
        # The golden evaluator owns verdict semantics. A structured report is
        # required for both passes and failures; an uncaught traceback is not
        # a valid evaluator verdict and must never masquerade as a killed mutant.
        try:
            report = json.loads((clone / "semantic-evals/reports/golden.json").read_text(encoding="utf-8"))
        except (OSError, TypeError, ValueError):
            report = None
        if not isinstance(report, dict) or not isinstance(report.get("passed"), bool):
            status = "invalid"
        elif proc.returncode == 0 and report["passed"] and report.get("caseCount", 0) > 0:
            status = "passed"
        elif proc.returncode == 1 and not report["passed"] and report.get("caseCount", 0) > 0:
            # The evaluator has a separate per-candidate subprocess timeout.
            # Do not count a caught candidate timeout as a semantic test failure.
            checks = [check for case in report.get("cases", []) for check in case.get("checks", [])]
            status = ("timeout" if any(check.get("id") == "evaluation-error"
                      and "TimeoutExpired:" in check.get("error", "") for check in checks) else "failed")
        else:
            status = "invalid"
    result = {"stage": name, "status": status, "exitCode": proc.returncode,
              "seconds": round(time.monotonic() - start, 3),
              "stdoutTail": tail(proc.stdout), "stderrTail": tail(proc.stderr)}
    if name == "golden" and isinstance(report, dict):
        result["goldenCaseCount"] = report.get("caseCount", 0)
        result["goldenFailedChecks"] = [
            {"case": case.get("id"), "check": check.get("id")}
            for case in report.get("cases", [])
            for check in case.get("checks", [])
            if check.get("passed") is False
        ]
    return result


def trial(source: Path, mutation: Mutation | None, timeout: int) -> dict:
    start = time.monotonic()
    result = {"id": mutation.id if mutation else "baseline",
              "description": mutation.description if mutation else "Unmodified compiler",
              "stages": []}
    try:
        with tempfile.TemporaryDirectory(prefix="ql-semantic-mutant-") as directory:
            clone = Path(directory)
            copy_fixture_tree(source, clone)
            if mutation:
                apply_mutation(clone / TARGET, mutation)
                result["sourceDigest"] = hashlib.sha256((clone / TARGET).read_bytes()).hexdigest()
            for stage in STAGES:
                outcome = execute_stage(stage, clone, timeout)
                result["stages"].append(outcome)
                if outcome["status"] != "passed":
                    result["status"] = ("killed" if mutation and outcome["status"] == "failed"
                                        else outcome["status"])
                    break
            else:
                result["status"] = "survived" if mutation else "passed"
    except (OSError, ValueError, SyntaxError) as exc:
        result.update(status="invalid", error=f"{type(exc).__name__}: {exc}")
    result["seconds"] = round(time.monotonic() - start, 3)
    return result


def evaluate(source: Path, workers: int = 4, timeout: int = 180) -> dict:
    start = time.monotonic()
    original_digest = hashlib.sha256((source / TARGET).read_bytes()).hexdigest()
    outcomes = []
    # Freeze the entire allowed corpus once; every worker and the clean control
    # must exercise the same oracle and test bytes, even if a developer edits
    # the working tree while a long matrix is executing.
    snapshot_digest = None
    try:
        with tempfile.TemporaryDirectory(prefix="ql-semantic-mutation-snapshot-") as directory:
            snapshot = Path(directory)
            copy_fixture_tree(source, snapshot)
            manifest = [
                (path.relative_to(snapshot).as_posix(), hashlib.sha256(path.read_bytes()).hexdigest())
                for path in sorted(snapshot.rglob("*")) if path.is_file()
            ]
            snapshot_digest = hashlib.sha256(json.dumps(manifest, separators=(",", ":")).encode()).hexdigest()
            baseline = trial(snapshot, None, timeout)
            print(f"BASELINE {baseline['status']} ({baseline['seconds']}s)", file=sys.stderr, flush=True)
            if baseline["status"] == "passed":
                completed = {}
                with ThreadPoolExecutor(max_workers=workers) as executor:
                    pending = {executor.submit(trial, snapshot, mutant, timeout): mutant.id
                               for mutant in MUTATIONS}
                    for future in as_completed(pending):
                        result = future.result()
                        completed[result["id"]] = result
                        print(f"{len(completed)}/{len(MUTATIONS)} {result['id']} {result['status']} "
                              f"({result['seconds']}s)", file=sys.stderr, flush=True)
                outcomes = [completed[mutant.id] for mutant in MUTATIONS]
    except (OSError, ValueError, SyntaxError) as exc:
        baseline = {"id": "baseline", "status": "invalid", "stages": [],
                    "error": f"{type(exc).__name__}: {exc}"}
    counts = {status: sum(item["status"] == status for item in outcomes)
              for status in ("killed", "survived", "invalid", "timeout")}
    # Invalid or timed out mutants never disappear from the denominator.
    score = round(100 * counts["killed"] / len(MUTATIONS), 2)
    unchanged = original_digest == hashlib.sha256((source / TARGET).read_bytes()).hexdigest()
    passed = (baseline["status"] == "passed" and len(outcomes) == len(MUTATIONS)
              and counts["killed"] == len(MUTATIONS) and unchanged)
    return {"schemaVersion": 1, "status": "passed" if passed else "failed",
            "scope": "curated semantic compiler mutations; not exhaustive mutation coverage",
            "originalSourceDigest": original_digest, "originalSourceUnchanged": unchanged,
            "frozenTestCorpusDigest": snapshot_digest,
            "baseline": baseline, "configuredMutants": len(MUTATIONS),
            "executedMutants": len(outcomes), "counts": counts, "mutationScorePercent": score,
            "requiredMutationScorePercent": 100, "mutants": outcomes,
            "seconds": round(time.monotonic() - start, 3)}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workers", type=int, default=4, choices=range(1, 9), metavar="N")
    parser.add_argument("--timeout", type=int, default=180, metavar="SECONDS",
                        help="Timeout per test stage in seconds")
    parser.add_argument("--report", type=Path, help="Optional JSON report path (stdout always emits JSON)")
    args = parser.parse_args()
    if args.timeout < 1:
        parser.error("--timeout must be positive")
    result = evaluate(ROOT, args.workers, args.timeout)
    report = json.dumps(result, indent=2, ensure_ascii=False) + "\n"
    if args.report:
        args.report.parent.mkdir(parents=True, exist_ok=True)
        # Stage and replace the report atomically so a failed write is explicit.
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", delete=False,
                                         dir=args.report.parent, prefix=".mutation-") as handle:
            handle.write(report)
            tmp = Path(handle.name)
        try:
            tmp.replace(args.report)
        finally:
            tmp.unlink(missing_ok=True)
    print(report, end="")
    if result["status"] == "passed":
        return 0
    if (result["baseline"]["status"] != "passed" or result["counts"]["invalid"]
            or result["counts"]["timeout"] or not result["originalSourceUnchanged"]):
        return 2
    return 1


if __name__ == "__main__":
    sys.exit(main())
