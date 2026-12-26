"""Deterministically compile an allowlisted discovery document into a validated RDF graph.

M1 performs no natural-language interpretation and does not run an LLM, read a
project, or evaluate business behavior. The parent provides only schema-validated
data over stdin; all ontology and query files are trusted versioned resources.
"""
import hashlib
import json
import re
from pathlib import Path

from jsonschema import Draft202012Validator
from owlrl import DeductiveClosure, OWLRL_Semantics
from pyshacl import validate
from rdflib import Graph, Literal, Namespace, RDF, RDFS, URIRef, XSD

ONTOLOGY = Path(__file__).resolve().parent.parent / "ontology"
QL = Namespace("https://qualitylab.dev/ontology/core#")
STATUSES = {"specified": QL.Specified, "discovered": QL.Discovered, "observed": QL.Observed}
LINK_TYPES = {
    "navigatesTo": ("Screen", "Screen"),
    "observedFor": ("Screen", "IdentityAlias"),
    "describesOperation": ("ApiProperty", "ApiOperation"),
}


def digest(value):
    """Canonical JSON digest, independent of key order."""
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()).hexdigest()


def text(value):
    return Literal(value, datatype=XSD.string)



# Defense in depth: a permitted filename alone is not proof that a fact came
# from the approved part of that artifact. Match the projection's source paths
# so direct compiler callers cannot relabel arbitrary manifest content.
PROPERTY_POINTER = r"/api/operations/[0-9]+/(requestSchema|responseSchema)/properties/[A-Za-z0-9_.-]{1,160}"
RECORD_POINTERS = {
    "UserStory": r"/requirements/userStories/[0-9]+",
    "AcceptanceCriterion": r"/requirements/acceptanceCriteria/[0-9]+",
    "ApiOperation": r"/api/operations/[0-9]+",
    "ApiProperty": PROPERTY_POINTER,
    "IdentityAlias": r"/web/runtimeGraph/pages/[0-9]+",
}
LINK_POINTERS = {
    "observedFor": r"/web/runtimeGraph/pages/[0-9]+",
    "navigatesTo": r"/web/runtimeGraph/edges/[0-9]+",
    "describesOperation": PROPERTY_POINTER,
}


def validate_record_pointer(record):
    kind = record["kind"]
    attributes = record["attributes"]
    pointer = record["source"]["pointer"]
    pattern = (r"/web/runtimeGraph/pages/[0-9]+" if record["status"] == "observed"
               else r"/web/screens/[0-9]+") if kind == "Screen" else RECORD_POINTERS[kind]
    match = re.fullmatch(pattern, pointer)
    if not match:
        raise ValueError("Record pointer is outside its permitted source category")
    if kind == "ApiProperty" and match.group(1) != attributes["direction"] + "Schema":
        raise ValueError("API property direction does not match its source pointer")
    if kind in {"Screen", "ApiOperation"} and any(part in {".", ".."} for part in attributes["path"].split("/")):
        raise ValueError("Dot segments are not permitted in interface routes")


def validate_link_pointer(link, left):
    pointer = link["source"]["pointer"]
    if not re.fullmatch(LINK_POINTERS[link["kind"]], pointer):
        raise ValueError("Relationship pointer is outside its permitted source category")
    if link["kind"] in {"describesOperation", "observedFor"} and pointer != left["source"]["pointer"]:
        raise ValueError("Relationship pointer does not match the originating record")



def compile_graph(document):
    schema = json.loads((ONTOLOGY / "schemas/evidence-v1.schema.json").read_text())
    # Do not pass remote schema resolvers; the contract uses only local references.
    Draft202012Validator(schema).validate(document)
    core = Graph().parse(ONTOLOGY / "core/quality.ttl", format="turtle")
    graph = Graph()
    graph.bind("ql", QL)
    scope = Namespace(f"urn:qualitylab:project:{document['projectId']}:")
    graph.bind("app", scope)
    records = {}
    for record in document["records"]:
        if record["id"] in records:
            raise ValueError("Duplicate record identifier")
        records[record["id"]] = record
    seen_links = set()

    def node(record_id):
        return URIRef(scope[f"record:{record_id}"])

    def evidence(subject, source):
        ref = URIRef(scope[f"evidence:{digest(source)}"])
        graph.add((subject, QL.source, ref))
        graph.add((ref, RDF.type, QL.EvidenceReference))
        for field in ("artifact", "sha256", "pointer"):
            graph.add((ref, QL[field], text(source[field])))

    for record in records.values():
        # The typed status and source category must agree; syntactically valid
        # provenance must not relabel a runtime observation as a specification.
        source = record["source"]
        requirement = record["kind"] in {"UserStory", "AcceptanceCriterion"}
        if requirement:
            expected = "/requirements/userStories/" if record["kind"] == "UserStory" else "/requirements/acceptanceCriteria/"
            if source["artifact"] != "application-model.json" or not source["pointer"].startswith(expected):
                raise ValueError("Requirement provenance does not match its source category")
        elif source["artifact"] != "application-manifest.json":
            raise ValueError("Interface provenance must come from the pre-execution manifest")
        validate_record_pointer(record)
        subject = node(record["id"])
        graph.add((subject, RDF.type, QL[record["kind"]]))
        graph.add((subject, RDFS.label, text(record["label"])))
        graph.add((subject, QL.status, STATUSES[record["status"]]))
        graph.add((subject, QL.projectId, text(document["projectId"])))
        graph.add((subject, QL.runId, text(document["runId"])))
        evidence(subject, record["source"])
        for key, value in record["attributes"].items():
            graph.add((subject, QL[key], text(value)))

    for link in document["links"]:
        if link["id"] in seen_links:
            raise ValueError("Duplicate relationship identifier")
        seen_links.add(link["id"])
        left, right = records.get(link["from"]), records.get(link["to"])
        if not left or not right or (left["kind"], right["kind"]) != LINK_TYPES[link["kind"]]:
            raise ValueError("Relationship endpoints do not match the semantic contract")
        if link["source"]["artifact"] != "application-manifest.json":
            raise ValueError("Relationship provenance must come from the pre-execution manifest")
        if link["kind"] == "observedFor" and (left["status"] != "observed"
                or left["attributes"]["role"] != right["label"]):
            raise ValueError("Screen identity must match the observed identity alias")
        if link["kind"] == "navigatesTo" and (left["status"] != "observed" or right["status"] != "observed"
                or left["attributes"]["role"] != right["attributes"]["role"]):
            raise ValueError("Navigation must connect observed screens in the same identity")
        validate_link_pointer(link, left)
        predicate = QL[link["kind"]]
        graph.add((node(link["from"]), predicate, node(link["to"])))
        ref = URIRef(scope[f"relationship:{link['id']}"])
        graph.add((ref, RDF.type, QL.RelationshipEvidence))
        graph.add((ref, QL["from"], node(link["from"])))
        graph.add((ref, QL.to, node(link["to"])))
        graph.add((ref, QL.predicate, predicate))
        evidence(ref, link["source"])

    return graph, core


def validate_and_query(graph, core):
    """Validate the shape of facts, not their truth, then perform bounded OWL RL inference."""
    shapes = Graph().parse(ONTOLOGY / "shapes/evidence.shacl.ttl", format="turtle")
    conforms, _, report = validate(graph, shacl_graph=shapes, ont_graph=core,
                                   inference="rdfs", do_owl_imports=False, advanced=False)
    if not conforms:
        raise ValueError(f"SHACL validation failed: {report}")
    # Inferred triples are kept apart from asserted evidence. OWL RL here is used
    # for class entailment; it does not calculate expected business outcomes.
    inferred = graph + core
    DeductiveClosure(OWLRL_Semantics).expand(inferred)
    queries = {}
    for name in ("inventory", "requirements-without-semantic-assertions", "navigation"):
        result = inferred.query((ONTOLOGY / f"queries/{name}.rq").read_text())
        queries[name] = [{str(key): str(value) for key, value in row.asdict().items()} for row in result]
    return queries


def compile_document(document):
    graph, core = compile_graph(document)
    queries = validate_and_query(graph, core)
    stable = sorted(line for line in graph.serialize(format="nt").splitlines() if line.strip())
    return {
        "version": 1,
        "status": "validated",
        "inputDigest": digest(document),
        "graphDigest": hashlib.sha256("\n".join(stable).encode()).hexdigest(),
        "recordCount": len(document["records"]),
        "relationshipCount": len(document["links"]),
        "assertedTripleCount": len(graph),
        "queries": queries,
        "omissions": document["omissions"],
        "turtle": graph.serialize(format="turtle"),
    }
