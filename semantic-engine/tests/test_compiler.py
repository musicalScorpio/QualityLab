"""Isolated unit fixtures test compiler correctness, not benchmark discoveries."""
import copy
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from compiler import compile_document, compile_graph, validate_and_query, QL
from rdflib import RDF
from jsonschema import ValidationError


def fixture():
    return {
        "version": 1,
        "projectId": "PRJ-example",
        "runId": "01ARZ3NDEKTSV4RRFFQ69G5FAV",
        "records": [{
            "id": "a" * 64, "kind": "AcceptanceCriterion", "label": "A saved record has a title.",
            "status": "specified", "source": {"artifact": "application-model.json", "sha256": "b" * 64, "pointer": "/requirements/acceptanceCriteria/0"},
            "attributes": {"externalId": "AC-1", "requirementFile": "docs/qualitylab-requirements/spec.md"},
        }],
        "links": [],
        "omissions": {"unapprovedRequirement": 0, "invalidRecord": 0, "unresolvedNavigation": 0},
    }


class CompilerTests(unittest.TestCase):
    def test_compiler_validates_and_queries_with_stable_digest(self):
        first = compile_document(fixture())
        second = compile_document(copy.deepcopy(fixture()))
        self.assertEqual(first["graphDigest"], second["graphDigest"])
        self.assertEqual(first["status"], "validated")
        self.assertEqual(first["recordCount"], 1)
        self.assertEqual(len(first["queries"]["requirements-without-semantic-assertions"]), 1)
        self.assertTrue(any(row["kind"].endswith("#Requirement") for row in first["queries"]["inventory"]))

    def test_rejects_unknown_fields_and_invalid_provenance(self):
        doc = fixture()
        doc["records"][0]["source"]["artifact"] = "registries/hidden.json"
        with self.assertRaises(ValidationError):
            compile_graph(doc)
        doc = fixture()
        doc["records"][0]["attributes"]["injected"] = "no"
        with self.assertRaises(ValidationError):
            compile_graph(doc)

    def test_rejects_wrong_source_category(self):
        doc = fixture()
        doc["records"][0]["source"]["artifact"] = "application-manifest.json"
        with self.assertRaises(ValueError):
            compile_graph(doc)

    def test_rejects_dangling_link_and_duplicate_id(self):
        doc = fixture()
        doc["links"].append({"id": "c" * 64, "kind": "navigatesTo", "from": "a" * 64, "to": "d" * 64,
                             "source": doc["records"][0]["source"]})
        with self.assertRaises(ValueError):
            compile_graph(doc)
        doc = fixture()
        doc["records"].append(copy.deepcopy(doc["records"][0]))
        with self.assertRaises(ValueError):
            compile_graph(doc)

    def test_shacl_rejects_missing_provenance(self):
        graph, core = compile_graph(fixture())
        node = next(graph.subjects(RDF.type, QL.AcceptanceCriterion))
        graph.remove((node, QL.source, None))
        with self.assertRaises(ValueError):
            validate_and_query(graph, core)


if __name__ == "__main__":
    unittest.main()
