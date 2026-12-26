"""Independent, seeded M1 contract tests; no application, LLM or known-defect data.

The fixtures in this module are independently generated from the published
M1 vocabulary/JSON contract. They exercise invariants rather than snapshots of
compiler internals. Negative cases simulate untrusted structured evidence.
"""
import copy
import hashlib
from pathlib import Path
import random
import sys
import unittest

from jsonschema import ValidationError
from rdflib import Graph, Literal, Namespace, RDF, RDFS, URIRef, XSD
from rdflib.compare import isomorphic

# Permit both direct unittest discovery and isolated mutation runner copies.
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "semantic-engine"))
from compiler import compile_document, compile_graph, validate_and_query

QL = Namespace("https://qualitylab.dev/ontology/core#")
RUN_A = "01ARZ3NDEKTSV4RRFFQ69G5FAV"
RUN_B = "01ARZ3NDEKTSV4RRFFQ69G5FAW"
MODEL = "application-model.json"
MANIFEST = "application-manifest.json"
REJECTED = (ValueError, ValidationError)


def stable_id(value):
    return hashlib.sha256(value.encode("utf8")).hexdigest()


def s(value):
    return Literal(value, datatype=XSD.string)


def source(pointer, artifact=MANIFEST):
    return {"artifact": artifact, "pointer": pointer, "sha256": stable_id(artifact)}


def record(key, kind, label, status, pointer, attrs, artifact=MANIFEST):
    return {
        "id": stable_id(key), "kind": kind, "label": label, "status": status,
        "attributes": attrs, "source": source(pointer, artifact),
    }


def relationship(key, kind, left, right, pointer):
    return {"id": stable_id(key), "kind": kind, "from": stable_id(left),
            "to": stable_id(right), "source": source(pointer)}


def document(seed=42):
    """An invented observatory scheduling service, parameterized deterministically."""
    rng = random.Random(seed)
    count = rng.randint(1, 3)
    records = [
        record("story", "UserStory", "Reserve a telescope", "specified",
               "/requirements/userStories/0", {"externalId": "OBS-US-1", "requirementFile": "docs/qualitylab-requirements/observatory.md"}, MODEL),
        record("GET", "ApiOperation", "GET /timeslots", "discovered", "/api/operations/0", {"path": "/timeslots", "method": "GET"}),
        record("property", "ApiProperty", "available", "discovered", "/api/operations/0/responseSchema/properties/available", {"direction": "response", "dataType": "boolean"}),
        record("POST", "ApiOperation", "POST /sessions", "discovered", "/api/operations/1", {"path": "/sessions", "method": "POST"}),
        record("visitor", "IdentityAlias", "visitor", "observed", "/web/runtimeGraph/pages/0", {}),
        record("staff", "IdentityAlias", "staff", "observed", "/web/runtimeGraph/pages/2", {}),
        record("lobby", "Screen", "Visitor lobby", "observed", "/web/runtimeGraph/pages/0", {"path": "/lobby", "role": "visitor"}),
        record("schedule", "Screen", "Visitor schedule", "observed", "/web/runtimeGraph/pages/1", {"path": "/schedule", "role": "visitor"}),
        record("staff-lobby", "Screen", "Staff lobby", "observed", "/web/runtimeGraph/pages/2", {"path": "/lobby", "role": "staff"}),
        record("declared", "Screen", "Declared route", "discovered", "/web/screens/0", {"path": "/sessions", "role": "unspecified"}),
    ]
    for index in range(count):
        records.append(record(f"criterion-{index}", "AcceptanceCriterion", f"Reservation criterion {index}", "specified",
                              f"/requirements/acceptanceCriteria/{index}", {"externalId": f"OBS-AC-{index}", "requirementFile": "docs/qualitylab-requirements/observatory.md"}, MODEL))
    return {"version": 1, "projectId": f"observatory-{seed}", "runId": RUN_A,
            "records": records, "links": [
                relationship("property-op", "describesOperation", "property", "GET", "/api/operations/0/responseSchema/properties/available"),
                relationship("lobby-actor", "observedFor", "lobby", "visitor", "/web/runtimeGraph/pages/0"),
                relationship("schedule-actor", "observedFor", "schedule", "visitor", "/web/runtimeGraph/pages/1"),
                relationship("staff-actor", "observedFor", "staff-lobby", "staff", "/web/runtimeGraph/pages/2"),
                relationship("navigation", "navigatesTo", "lobby", "schedule", "/web/runtimeGraph/edges/0"),
            ], "omissions": {"unapprovedRequirement": 0, "invalidRecord": 0, "unresolvedNavigation": 0}}


def node(doc, key):
    return URIRef(f"urn:qualitylab:project:{doc['projectId']}:record:{stable_id(key)}")


def rec(doc, key):
    return next(item for item in doc["records"] if item["id"] == stable_id(key))


def rel(doc, key):
    return next(item for item in doc["links"] if item["id"] == stable_id(key))


class IndependentContractTests(unittest.TestCase):
    def test_seeded_record_fact_and_provenance_invariants(self):
        """Every accepted input record is traceable and no extra record is invented."""
        for seed in (7, 21, 41, 44, 89, 120, 220, 911):
            with self.subTest(seed=seed):
                doc = document(seed)
                graph, _ = compile_graph(doc)
                scope = f"urn:qualitylab:project:{doc['projectId']}:record:"
                expected = {URIRef(scope + item["id"]) for item in doc["records"]}
                actual = {n for n in graph.subjects(RDF.type) if str(n).startswith(scope)}
                self.assertEqual(expected, actual)
                for item in doc["records"]:
                    subject = URIRef(scope + item["id"])
                    self.assertEqual({QL[item["kind"]]}, set(graph.objects(subject, RDF.type)))
                    self.assertEqual({s(item["label"])}, set(graph.objects(subject, RDFS.label)))
                    self.assertEqual({s(doc["runId"])}, set(graph.objects(subject, QL.runId)))
                    self.assertEqual({s(doc["projectId"])}, set(graph.objects(subject, QL.projectId)))
                    self.assertEqual({QL[item["status"].capitalize()]}, set(graph.objects(subject, QL.status)))
                    for key, val in item["attributes"].items():
                        self.assertEqual({s(val)}, set(graph.objects(subject, QL[key])))
                    self.assert_source(graph, subject, item["source"])
                for link in doc["links"]:
                    left, right = (URIRef(scope + link[key]) for key in ("from", "to"))
                    predicate = QL[link["kind"]]
                    self.assertIn((left, predicate, right), graph)
                    evidence = URIRef(f"urn:qualitylab:project:{doc['projectId']}:relationship:{link['id']}")
                    self.assertIn((evidence, RDF.type, QL.RelationshipEvidence), graph)
                    self.assertIn((evidence, QL["from"], left), graph)
                    self.assertIn((evidence, QL.to, right), graph)
                    self.assertIn((evidence, QL.predicate, predicate), graph)
                    self.assert_source(graph, evidence, link["source"])
                for forbidden_kind in (QL.BusinessConcept, QL.BusinessRule, QL.Assertion, QL.Finding, QL.Observation):
                    self.assertFalse(list(graph.subjects(RDF.type, forbidden_kind)))

    def assert_source(self, graph, subject, expected):
        refs = list(graph.objects(subject, QL.source))
        self.assertEqual(1, len(refs))
        ref = refs[0]
        self.assertIn((ref, RDF.type, QL.EvidenceReference), graph)
        for field, value in expected.items():
            self.assertEqual({s(value)}, set(graph.objects(ref, QL[field])))

    def test_permutation_preserves_graph_digest_and_query_semantics(self):
        """Order of evidence records/links is not business meaning."""
        doc = document(821)
        permuted = copy.deepcopy(doc)
        rng = random.Random(19)
        rng.shuffle(permuted["records"])
        rng.shuffle(permuted["links"])
        actual, changed = compile_document(doc), compile_document(permuted)
        self.assertEqual(actual["graphDigest"], changed["graphDigest"])
        self.assertEqual(actual["queries"], changed["queries"])
        self.assertTrue(isomorphic(Graph().parse(data=actual["turtle"], format="turtle"),
                                   Graph().parse(data=changed["turtle"], format="turtle")))

    def test_json_key_order_preserves_snapshot_identity(self):
        def reverse_keys(obj):
            if isinstance(obj, dict):
                return {key: reverse_keys(val) for key, val in reversed(list(obj.items()))}
            if isinstance(obj, list):
                return [reverse_keys(val) for val in obj]
            return obj
        doc = document()
        actual, changed = compile_document(doc), compile_document(reverse_keys(doc))
        self.assertEqual(actual["inputDigest"], changed["inputDigest"])
        self.assertEqual(actual["graphDigest"], changed["graphDigest"])

    def test_project_scope_and_run_specific_provenance(self):
        doc = document()
        other_project = copy.deepcopy(doc)
        other_project["projectId"] = "another-observatory"
        other_run = copy.deepcopy(doc)
        other_run["runId"] = RUN_B
        graph, _ = compile_graph(doc)
        scoped, _ = compile_graph(other_project)
        another_run, _ = compile_graph(other_run)
        current, new = node(doc, "GET"), node(other_project, "GET")
        self.assertNotEqual(current, new)
        self.assertNotIn((current, RDF.type, QL.ApiOperation), scoped)
        self.assertIn((new, RDF.type, QL.ApiOperation), scoped)
        self.assertEqual(current, node(other_run, "GET"))
        self.assertIn((current, QL.runId, s(RUN_A)), graph)
        self.assertIn((current, QL.runId, s(RUN_B)), another_run)
        self.assertNotIn((current, QL.runId, s(RUN_A)), another_run)

    def test_competency_results_and_inferred_facts_do_not_pollute_assertions(self):
        doc = document()
        graph, core = compile_graph(doc)
        before = set(graph)
        result = validate_and_query(graph, core)
        self.assertEqual(before, set(graph), "Reasoning must not mutate asserted graph")
        count = len([r for r in doc["records"] if r["kind"] == "AcceptanceCriterion"])
        inventory = {row["kind"]: int(row["count"]) for row in result["inventory"]}
        self.assertEqual({str(QL.AcceptanceCriterion): count, str(QL.UserStory): 1,
                          str(QL.Requirement): count + 1, str(QL.ApiOperation): 2,
                          str(QL.ApiProperty): 1, str(QL.Screen): 4,
                          str(QL.IdentityAlias): 2, str(QL.DiscoveryRecord): len(doc["records"])}, inventory)
        self.assertEqual([{"fromPath": "/lobby", "toPath": "/schedule", "role": "visitor"}], result["navigation"])
        expected_gaps = {f"OBS-AC-{index}" for index in range(count)}
        self.assertEqual(expected_gaps, {row["externalId"] for row in result["requirements-without-semantic-assertions"]})
        self.assertNotIn((node(doc, "story"), RDF.type, QL.Requirement), graph)

    def test_omission_metrics_are_not_semantic_facts(self):
        doc = document()
        modified = copy.deepcopy(doc)
        modified["omissions"]["invalidRecord"] = 57
        original, after = compile_document(doc), compile_document(modified)
        self.assertEqual(original["graphDigest"], after["graphDigest"])
        self.assertNotEqual(original["inputDigest"], after["inputDigest"])
        self.assertEqual(57, after["omissions"]["invalidRecord"])

    def test_literal_injection_remains_literal_not_executable_rdf(self):
        doc = document()
        injected = 'Telescope "night"\n雪 . <urn:synthetic:alien> <urn:synthetic:predicate> <urn:synthetic:object> .'
        rec(doc, "story")["label"] = injected
        compiled = compile_document(doc)
        graph = Graph().parse(data=compiled["turtle"], format="turtle")
        self.assertEqual([s(injected)], list(graph.objects(node(doc, "story"), RDFS.label)))
        self.assertEqual([], list(graph.triples((URIRef("urn:synthetic:alien"), None, None))))
        self.assertFalse(list(graph.triples((None, URIRef("urn:synthetic:predicate"), None))))

    def test_strict_schema_rejects_unknown_or_forbidden_fields_and_status(self):
        for name, modify in [
            ("unknown top-level field", lambda d: d.update({"holdoutCanary": "never-project-this"})),
            ("record field", lambda d: rec(d, "story").update({"holdoutCanary": "never-project-this"})),
            ("arbitrary predicate", lambda d: rec(d, "story")["attributes"].update({"verifies": "never-project-this"})),
            ("observed requirement", lambda d: rec(d, "story").update(status="observed")),
            ("invented business rule", lambda d: rec(d, "story").update(kind="BusinessRule")),
            ("invalid hash", lambda d: rec(d, "story")["source"].update(sha256="not-a-hash")),
            ("non-local pointer", lambda d: rec(d, "story")["source"].update(pointer="https://example.invalid")),
            ("invalid method", lambda d: rec(d, "GET")["attributes"].update(method="CONNECT")),
            ("URL rather than path", lambda d: rec(d, "GET")["attributes"].update(path="https://example.invalid/")),
            ("invalid run ID", lambda d: d.update(runId="../escape")),
            ("invalid version", lambda d: d.update(version=2)),
            ("negative metric", lambda d: d["omissions"].update(invalidRecord=-1)),
        ]:
            with self.subTest(name=name):
                doc = document()
                modify(doc)
                with self.assertRaises(REJECTED):
                    compile_graph(doc)

    def test_multiple_duplicate_and_dangling_relationship_cases(self):
        for name, modify in [
            ("duplicate record", lambda d: d["records"].append(copy.deepcopy(rec(d, "story")))),
            ("colliding record ID", lambda d: rec(d, "GET").update(id=stable_id("story"))),
            ("duplicate relationship", lambda d: d["links"].append(copy.deepcopy(rel(d, "navigation")))),
            ("dangling source", lambda d: rel(d, "navigation").update({"from": stable_id("absent")})),
            ("dangling target", lambda d: rel(d, "navigation").update(to=stable_id("absent"))),
            ("wrong relation type", lambda d: rel(d, "navigation").update(to=stable_id("GET"))),
            ("property to actor", lambda d: rel(d, "property-op").update(to=stable_id("visitor"))),
        ]:
            with self.subTest(name=name):
                doc = document()
                modify(doc)
                with self.assertRaises(REJECTED):
                    compile_graph(doc)

    def test_role_and_status_guards(self):
        for name, modify in [
            ("navigation across users", lambda d: rel(d, "navigation").update(to=stable_id("staff-lobby"))),
            ("unobserved target", lambda d: rec(d, "schedule").update(status="discovered")),
            ("unobserved source", lambda d: rec(d, "lobby").update(status="discovered")),
            ("mismatched actor", lambda d: rel(d, "lobby-actor").update(to=stable_id("staff"))),
            ("unobserved screen assigned actor", lambda d: rec(d, "lobby").update(status="discovered")),
        ]:
            with self.subTest(name=name):
                doc = document()
                modify(doc)
                with self.assertRaises(REJECTED):
                    compile_graph(doc)

    def test_provenance_source_categories_cannot_be_swapped(self):
        for name, modify in [
            ("story pointer to unrelated collection", lambda d: rec(d, "story")["source"].update(pointer="/requirements/acceptanceCriteria/0")),
            ("criterion wrong artifact", lambda d: next(x for x in d["records"] if x["kind"] == "AcceptanceCriterion")["source"].update(artifact=MANIFEST)),
            ("operation wrong artifact", lambda d: rec(d, "GET")["source"].update(artifact=MODEL)),
            ("link wrong artifact", lambda d: rel(d, "navigation")["source"].update(artifact=MODEL)),
        ]:
            with self.subTest(name=name):
                doc = document()
                modify(doc)
                with self.assertRaises(REJECTED):
                    compile_graph(doc)

    def test_graph_contract_rejects_tampered_provenance_and_cardinality(self):
        for kind in ("label absent", "duplicate label", "evidence hash absent", "property unlinked", "property linked twice", "relationship predicate absent"):
            with self.subTest(kind=kind):
                doc = document()
                graph, core = compile_graph(doc)
                subject = node(doc, "GET")
                if kind == "label absent":
                    graph.remove((subject, RDFS.label, None))
                elif kind == "duplicate label":
                    graph.add((subject, RDFS.label, s("alternate label")))
                elif kind == "evidence hash absent":
                    evidence = next(graph.objects(subject, QL.source))
                    graph.remove((evidence, QL.sha256, None))
                elif kind == "property unlinked":
                    graph.remove((node(doc, "property"), QL.describesOperation, None))
                elif kind == "property linked twice":
                    graph.add((node(doc, "property"), QL.describesOperation, node(doc, "POST")))
                else:
                    link = URIRef(f"urn:qualitylab:project:{doc['projectId']}:relationship:{stable_id('navigation')}")
                    graph.remove((link, QL.predicate, None))
                with self.assertRaisesRegex(ValueError, "SHACL validation failed"):
                    validate_and_query(graph, core)

    def test_defense_in_depth_rejects_wrong_manifest_pointer_category(self):
        """A trusted projector excludes these. Compiler should reject forged evidence too."""
        for key in ("GET", "property", "visitor", "lobby", "declared"):
            with self.subTest(record=key):
                doc = document()
                rec(doc, key)["source"]["pointer"] = "/evaluation/synthetic-holdout/0"
                with self.assertRaises(REJECTED):
                    compile_graph(doc)
        for key in ("navigation", "lobby-actor", "property-op"):
            with self.subTest(relationship=key):
                doc = document()
                rel(doc, key)["source"]["pointer"] = "/evaluation/synthetic-holdout/0"
                with self.assertRaises(REJECTED):
                    compile_graph(doc)

    def test_defense_in_depth_requires_exact_pointer_structure_and_direction(self):
        for key, pointer in (
            ("story", "/requirements/userStories/0/description"),
            ("story", "/requirements/userStories/not-an-index"),
            ("GET", "/api/operations/0/responseSchema"),
            ("GET", "/api/operations/not-an-index"),
            ("property", "/api/operations/0/requestSchema/properties/available"),
            ("property", "/api/operations/0/responseSchema/properties/available/type"),
            ("visitor", "/web/screens/0"),
            ("lobby", "/web/screens/0"),
            ("declared", "/web/runtimeGraph/pages/0"),
        ):
            with self.subTest(record=key, pointer=pointer):
                doc = document()
                rec(doc, key)["source"]["pointer"] = pointer
                with self.assertRaises(REJECTED):
                    compile_graph(doc)
        for key, pointer in (
            ("navigation", "/web/runtimeGraph/pages/0"),
            ("navigation", "/web/runtimeGraph/edges/0/action"),
            ("lobby-actor", "/web/runtimeGraph/edges/0"),
            ("property-op", "/api/operations/0/requestSchema/properties/available"),
            ("property-op", "/api/operations/0/responseSchema"),
        ):
            with self.subTest(relationship=key, pointer=pointer):
                doc = document()
                rel(doc, key)["source"]["pointer"] = pointer
                with self.assertRaises(REJECTED):
                    compile_graph(doc)

    def test_property_direction_conflict_rejected_even_with_matching_link_provenance(self):
        """Consistent record/link pointers must not disguise a response as a request fact."""
        doc = document()
        forged_pointer = "/api/operations/0/requestSchema/properties/available"
        property_record = rec(doc, "property")
        self.assertEqual("response", property_record["attributes"]["direction"])
        property_record["source"]["pointer"] = forged_pointer
        rel(doc, "property-op")["source"]["pointer"] = forged_pointer
        with self.assertRaisesRegex(ValueError, "direction does not match"):
            compile_graph(doc)

    def test_defense_in_depth_rejects_route_dot_segments(self):
        """Projection already rejects ambiguous dot-segment routes; schema boundary should agree."""
        for key in ("GET", "lobby"):
            for path in ("/../sessions", "/sessions/./today", "/sessions/.."):
                with self.subTest(record=key, path=path):
                    doc = document()
                    rec(doc, key)["attributes"]["path"] = path
                    with self.assertRaises(REJECTED):
                        compile_graph(doc)


if __name__ == "__main__":
    unittest.main()
