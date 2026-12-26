"""Small synthetic compiler contracts, independent of target data or discovery workers."""
import copy
import hashlib
import json
from pathlib import Path
import sys
import unittest

from rdflib import Graph, Literal, RDF, URIRef

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from domain import DOMAIN as D, compile_domain, compile_graph, query_graph


def packet():
    return {"version": 1, "claims": [], "sources": {"E1": "a" * 64, "E2": "b" * 64},
            "context": {"project": "archive", "tenant": "branch", "role": "guest", "revision": "r2"}}


def add(doc, kind, subject, predicate, value, scope="", condition="", exception="", unit="",
        domain="records", ref="E1"):
    # The public wire identity binds every qualifier, even when it is empty.
    context = doc["context"]
    identity = [1, context["project"], context["tenant"], context["role"], context["revision"],
                domain, ref, kind, subject, predicate, value, scope, condition, exception, unit]
    claim_id = hashlib.sha256(json.dumps(identity, ensure_ascii=False, separators=(",", ":")).encode()).hexdigest()
    doc["claims"].append({
        "type": kind, "subject": subject, "predicate": predicate, "value": value, "scope": scope,
        "condition": condition, "exception": exception, "unit": unit, "domain": domain, "evidence": ref,
        "id": claim_id, "disposition": "observed" if kind == "workflow" else "supported",
    })
    return URIRef("urn:qualitylab:claim:" + claim_id)


class DomainTests(unittest.TestCase):
    def test_legacy_query_contract(self):
        doc = packet()
        claim = add(doc, "workflow", "/x", "navigatesTo", "/y", "actor1", domain="")
        del doc["context"]
        self.assertEqual(compile_domain(doc)["queries"], {
            "inventory": [[str(claim), "workflow"]], "exceptions": [], "observations": [[str(claim), "/x"]],
        })

    def test_assertions_and_queries(self):
        doc = packet()
        concept = add(doc, "concept", "Shelf", "named", "Shelf")
        relation = add(doc, "relationship", "Shelf", "belongsTo", "Room")
        actor = add(doc, "role", "Keeper", "actor", "Keeper")
        rule = add(doc, "rule", "Shelf", "maxCount", "8", "Keeper", "unless closed", "Lead", "count")
        route = add(doc, "workflow", "/x", "navigatesTo", "/y", "actor1")
        result = compile_domain(doc)
        graph = Graph().parse(data=result["turtle"], format="turtle")
        self.assertFalse(any(graph.subjects(RDF.type, D.Declaration)))
        self.assertFalse(any(graph.subjects(RDF.type, D.Relation)))
        shelf = graph.value(concept, D.subjectRef)
        room = graph.value(relation, D.valueRef)
        self.assertEqual(shelf, graph.value(relation, D.subjectRef))
        self.assertEqual(graph.value(rule, D.actorRef), graph.value(actor, D.subjectRef))
        queries = result["queries"]
        self.assertEqual(len(queries["concepts"]), 2)
        self.assertIn([str(relation), str(shelf), "belongsTo", str(room)], queries["relations"])
        self.assertEqual(queries["constraints"], [[str(rule), str(shelf), "maxCount", "8"]])
        self.assertEqual(queries["observations"], [[str(route), "/x"]])
        self.assertEqual(queries["exceptions"], [[str(rule), "Lead"]])
        self.assertIn([str(rule), "E1", "a" * 64], queries["citations"])
        self.assertEqual([row[1] for row in queries["gaps"]], ["E2"])
        doc["claims"].reverse()
        again = compile_domain(doc)
        self.assertEqual(result["graphDigest"], again["graphDigest"])
        self.assertEqual(queries, again["queries"])
        doc["sources"]["E1"] = "f" * 64
        self.assertNotEqual(result["graphDigest"], compile_domain(doc)["graphDigest"])

    def test_subject_identity_distinguishes_scope_and_type(self):
        def entity(doc, kind="concept", domain="records"):
            claim = add(doc, kind, "Archivist", "actor" if kind == "role" else "named",
                        "Archivist", domain=domain)
            return compile_graph(doc).value(claim, D.subjectRef)

        original = entity(packet())
        self.assertNotEqual(original, entity(packet(), kind="role"))
        self.assertNotEqual(original, entity(packet(), domain="campus"))
        for key in packet()["context"]:
            doc = packet()
            doc["context"][key] += "2"
            self.assertNotEqual(original, entity(doc))
            doc["context"][key] += "3"
            with self.assertRaises(ValueError):
                compile_domain(doc)

    def test_state_and_field_direction(self):
        doc = packet()
        state = add(doc, "state", "Done", "state", "Done", "Task")
        transition = add(doc, "rule", "Task", "transition", "Done", condition="Open")
        other = add(doc, "state", "Done", "state", "Done", "Plan")
        field = add(doc, "attribute", "GET /items", "property", "uid", "response", unit="string")
        constraint = add(doc, "rule", "uid", "format", '"uuid"', "GET /items response", unit="string")
        graph = compile_graph(doc)
        self.assertEqual(graph.value(state, D.subjectRef), graph.value(transition, D.valueRef))
        self.assertNotEqual(graph.value(state, D.subjectRef), graph.value(other, D.subjectRef))
        self.assertEqual(graph.value(field, D.valueRef), graph.value(constraint, D.subjectRef))
        self.assertEqual(compile_domain(doc)["recordCount"], 5)
        for changes in ({"scope": "GET /items request"}, {"domain": "other"}, {"ref": "E2"},
                        {"unit": "number"}, {"value": "true"}):
            invalid = copy.deepcopy(doc)
            invalid["claims"].pop()
            add(invalid, "rule", "uid", "format", **{
                "value": '"uuid"', "scope": "GET /items response", "unit": "string", **changes})
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                compile_domain(invalid)

    def test_declaration_types_and_endpoints(self):
        doc = packet()
        attr = add(doc, "attribute", "POST /items", "property", "mass", "request", unit="number")
        add(doc, "attribute", "POST /items", "property", "kind", "request", unit="string", ref="E2")
        bound = add(doc, "rule", "mass", "minimum", "0.5", "POST /items request", unit="number")
        add(doc, "rule", "mass", "required", "true", "POST /items request", unit="number")
        add(doc, "rule", "kind", "enum", '["sample","receipt"]', "POST /items request", unit="string", ref="E2")
        graph = compile_graph(doc)
        self.assertEqual(graph.value(attr, D.valueRef), graph.value(bound, D.subjectRef))
        self.assertEqual(len(query_graph(graph, True)["constraints"]), 3)
        for predicate, value in (("required", "false"), ("minimum", "true"), ("maximum", "NaN"),
                                 ("minimum", '"3"'), ("enum", '["sample"]')):
            invalid = copy.deepcopy(doc)
            add(invalid, "rule", "mass", predicate, value, "POST /items request", unit="number")
            with self.subTest(predicate=predicate, value=value), self.assertRaises(ValueError):
                compile_domain(invalid)

    def test_empty_claims_keep_all_source_gaps_and_reject_bad_unused_input(self):
        doc = packet()
        self.assertEqual({row[1] for row in compile_domain(doc)["queries"]["gaps"]}, {"E1", "E2"})
        for changes in ({"sources": {"E1": "invalid"}}, {"context": None},
                        {"version": True}, {"query": "ASK {}"}, {"context": {**doc["context"], "tenant": "../other"}}):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                compile_domain({**doc, **changes})

    def test_rejects_invalid_authority_scope_and_references(self):
        doc = packet()
        add(doc, "workflow", "/x", "navigatesTo", "/y", "actor1")
        for edit in ({"disposition": "supported"}, {"id": "f" * 64}, {"type": "unknown"},
                     {"predicate": "DELETE WHERE"}, {"evidence": "E3"}, {"extra": "value"}):
            bad = copy.deepcopy(doc)
            bad["claims"][0].update(edit)
            with self.subTest(edit=edit), self.assertRaises(ValueError):
                compile_domain(bad)
        doc["claims"].append(doc["claims"][0])
        with self.assertRaises(ValueError):
            compile_domain(doc)
        for args in (("workflow", "Thing", "navigatesTo", "/a", "actor1"),
                     ("rule", "Thing", "transition", "Open"),
                     ("role", "Reader", "actor", "Writer"),
                     ("state", "Done", "state", "Done"),
                     ("concept", "A  B", "named", "A  B")):
            doc = packet()
            add(doc, *args)
            with self.subTest(args=args), self.assertRaises(ValueError):
                compile_domain(doc)

    def test_shapes_detect_corrupted_graph_and_queries_treat_literals_as_data(self):
        doc = packet()
        label = 'Record" . SERVICE ?target { ?s ?p ?o } #'
        claim = add(doc, "concept", label, "named", label)
        graph = compile_graph(doc)
        self.assertEqual(len(query_graph(graph, True)["concepts"]), 1)
        self.assertIn((claim, D.subject, Literal(label)), graph)
        graph.set((claim, D.sourceDigest, Literal("b" * 64)))
        with self.assertRaisesRegex(ValueError, "Domain constraints"):
            query_graph(graph, True)
