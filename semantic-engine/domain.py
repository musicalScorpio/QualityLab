"""M2 domain graph. Only broker-validated statements cross this boundary."""
import hashlib
import json
import math
import re
import unicodedata
from pathlib import Path

from owlrl import DeductiveClosure, OWLRL_Semantics
from pyshacl import validate
from rdflib import Graph, Literal, Namespace, RDF, RDFS, URIRef

DOMAIN = Namespace("urn:qualitylab:domain:")
KINDS = {
    "concept": {"named"},
    "role": {"actor"},
    "state": {"state"},
    "relationship": {"belongsTo"},
    "attribute": {"property"},
    "workflow": {"navigatesTo"},
    "rule": {"maxCount", "minCount", "exactCount", "required", "minimum", "maximum",
             "enum", "format", "requires", "allowed", "forbidden", "obligatory", "transition",
             "forbidTransition", "lt", "gt", "eq"},
}
FIELDS = ("evidence", "type", "subject", "predicate", "value", "scope", "condition",
          "exception", "unit", "domain")
RESOURCES = Path(__file__).resolve().parents[1] / "ontology"
CONTEXT = ("project", "tenant", "role", "revision")
IDENTIFIER = r"[A-Za-z0-9][A-Za-z0-9_.-]{0,79}"
ROUTE = r"/(?!/)[A-Za-z0-9/_.~{}:-]{0,499}"
OPERATION = rf"(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|TRACE) {ROUTE}"
DATA_TYPES = {"integer", "number", "string", "boolean", "array", "object", "null"}
DECLARATIONS = {"minimum", "maximum", "required", "enum", "format"}


def digest(parts):
    # Match the broker's JSON.stringify on tuples of strings and version number.
    canonical = json.dumps(parts, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(canonical.encode()).hexdigest()


def check_declaration(claim, attributes):
    operation, _, direction = claim["scope"].rpartition(" ")
    key = (claim["evidence"], claim["domain"], operation, direction, claim["subject"], claim["unit"])
    if key not in attributes:
        raise ValueError("Constraint has no matching typed field declaration")
    predicate, unit = claim["predicate"], claim["unit"]
    value = json.loads(claim["value"])
    if predicate == "required":
        return value is True
    if predicate in {"minimum", "maximum"}:
        return (unit in {"number", "integer"} and type(value) in (int, float)
                and math.isfinite(value))
    if predicate == "enum":
        return (unit == "string" and isinstance(value, list) and 0 < len(value) <= 20
                and all(isinstance(v, str) and re.fullmatch(IDENTIFIER, v) for v in value))
    return isinstance(value, str) and bool(re.fullmatch(IDENTIFIER, value))


def check_endpoints(claim, attributes):
    kind, predicate = claim["type"], claim["predicate"]
    subject, value, scope = claim["subject"], claim["value"], claim["scope"]
    condition, exception, unit = claim["condition"], claim["exception"], claim["unit"]
    plain = not (condition or exception or unit)
    if kind in {"concept", "role", "state"}:
        return plain and subject == value and bool(scope) == (kind == "state")
    if kind == "relationship":
        return plain and not scope
    if kind == "workflow":
        return (plain and scope and re.fullmatch(ROUTE, subject) and re.fullmatch(ROUTE, value)
                and all(segment not in {".", ".."} for path in (subject, value) for segment in path.split("/")))
    if kind == "attribute":
        return (not condition and not exception and re.fullmatch(OPERATION, subject)
                and re.fullmatch(r"[A-Za-z0-9_.-]{1,160}", value)
                and scope in {"request", "response"} and unit in DATA_TYPES)
    if predicate in DECLARATIONS:
        return not condition and not exception and check_declaration(claim, attributes)
    if predicate in {"maxCount", "minCount", "exactCount"}:
        return (scope and unit == "count" and re.fullmatch(r"[0-9]{1,9}", value)
                and (not condition or condition.startswith("unless ")))
    if predicate in {"transition", "forbidTransition"}:
        return condition and not scope and not exception and not unit
    if predicate in {"lt", "gt", "eq"}:
        return scope and unit and not condition and not exception
    if predicate == "requires":
        return not scope and not exception and not unit
    return plain and not scope


def scoped_endpoints(graph, node, claim, context, context_ref):
    """References name typed arguments. Only explicit declarations count as named concepts."""
    kind, predicate = claim["type"], claim["predicate"]
    subject, value, scope = claim["subject"], claim["value"], claim["scope"]

    def entity(key, category, label, *qualifiers):
        identity = digest([1, *context, claim["domain"], category, *qualifiers, label])
        ref = URIRef("urn:qualitylab:entity:" + identity)
        graph.add((ref, RDF.type, DOMAIN.Entity))
        graph.add((ref, RDF.type, DOMAIN[category]))
        graph.add((ref, DOMAIN.context, context_ref))
        if claim["domain"]:
            graph.add((ref, DOMAIN.domain, Literal(claim["domain"])))
        graph.add((ref, RDFS.label, Literal(label)))
        graph.add((node, DOMAIN[key], ref))

    if kind in {"concept", "relationship"}:
        entity("subjectRef", "ConceptRef", subject)
        entity("valueRef", "ConceptRef", value)
    elif kind == "role":
        entity("subjectRef", "ActorRef", subject)
    elif kind == "state":
        entity("subjectRef", "StateRef", subject, scope)
    elif kind == "workflow":
        entity("subjectRef", "ScreenRef", subject, scope)
        entity("valueRef", "ScreenRef", value, scope)
        entity("actorRef", "ActorRef", scope)
    elif kind == "attribute":
        entity("subjectRef", "OperationRef", subject)
        entity("valueRef", "FieldRef", value, subject, scope)
    elif predicate in DECLARATIONS:
        operation, _, direction = scope.rpartition(" ")
        entity("subjectRef", "FieldRef", subject, operation, direction)
    elif predicate in {"transition", "forbidTransition"}:
        entity("subjectRef", "ConceptRef", subject)
        entity("fromState", "StateRef", claim["condition"], subject)
        entity("valueRef", "StateRef", value, subject)
    elif predicate in {"lt", "gt", "eq"}:
        entity("subjectRef", "FieldRef", subject, scope)
        entity("valueRef", "FieldRef", value, scope)
    elif predicate in {"allowed", "forbidden", "obligatory"}:
        entity("subjectRef", "ActorRef", subject)
        entity("valueRef", "ActionRef", value)
    elif predicate == "requires":
        entity("subjectRef", "ConceptRef", subject)
        entity("valueRef", "FieldRef", value, subject)
    else:
        entity("subjectRef", "ConceptRef", subject)
        entity("actorRef", "ActorRef", scope)
        if claim["exception"]:
            entity("exceptionRef", "ActorRef", claim["exception"])


def check_document(document):
    if (not isinstance(document, dict) or set(document) - {"context"} != {"version", "claims", "sources"}
            or type(document["version"]) is not int or document["version"] != 1):
        raise ValueError("Invalid domain version")
    claims, sources = document["claims"], document["sources"]
    if not isinstance(claims, list) or len(claims) > 384 or not isinstance(sources, dict):
        raise ValueError("Invalid domain input")
    if len(sources) > 128 or not all(
            isinstance(ref, str) and re.fullmatch(r"E[1-9][0-9]{0,2}", ref)
            and isinstance(source, str) and re.fullmatch("[a-f0-9]{64}", source)
            for ref, source in sources.items()):
        raise ValueError("Invalid source")
    context = ()
    if "context" in document:
        supplied = document["context"]
        if not isinstance(supplied, dict) or set(supplied) != set(CONTEXT) or not all(
                isinstance(v, str) and re.fullmatch(IDENTIFIER, v) for v in supplied.values()):
            raise ValueError("Invalid domain context")
        context = tuple(supplied[key] for key in CONTEXT)
    seen = set()
    for claim in claims:
        if not isinstance(claim, dict) or set(claim) != {*FIELDS, "id", "disposition"} or not all(
                isinstance(v, str) and len(v) <= 256 for v in claim.values()):
            raise ValueError("Invalid claim shape")
        kind, ref = claim["type"], claim["evidence"]
        if claim["predicate"] not in KINDS.get(kind, ()) or claim["disposition"] != (
                "observed" if kind == "workflow" else "supported"):
            raise ValueError("Invalid claim authority")
        if ref not in sources:
            raise ValueError("Invalid reference")
        if not re.fullmatch("[a-f0-9]{64}", claim["id"]) or claim["id"] in seen:
            raise ValueError("Invalid identity")
        seen.add(claim["id"])
        if context:
            if not claim["subject"] or not claim["value"] or any(
                    v != unicodedata.normalize("NFC", " ".join(v.split())) or re.search(r"[<>\x00-\x1f]", v)
                    for v in claim.values()):
                raise ValueError("Invalid scoped text")
            identity = digest([1, *context, claim["domain"], *(claim[k] for k in FIELDS[:-1])])
            if claim["id"] != identity:
                raise ValueError("Claim identity does not match context")
    if context:
        attributes = {(c["evidence"], c["domain"], c["subject"], c["scope"], c["value"], c["unit"])
                      for c in claims if c["type"] == "attribute"}
        if not all(check_endpoints(c, attributes) for c in claims):
            raise ValueError("Invalid typed endpoints")
    return context


def compile_graph(document):
    context = check_document(document)
    sources = document["sources"]
    graph = Graph()
    graph.bind("domain", DOMAIN)
    if context:
        scope = URIRef("urn:qualitylab:context:" + digest([1, *context]))
        graph.add((scope, RDF.type, DOMAIN.Context))
        for key, value in zip(CONTEXT, context):
            graph.add((scope, DOMAIN[key], Literal(value)))
        references = {}
        for ref, source in sources.items():
            citation = URIRef("urn:qualitylab:source:" + digest([1, *context, ref, source]))
            references[ref] = citation
            graph.add((citation, RDF.type, DOMAIN.Source))
            graph.add((citation, DOMAIN.context, scope))
            graph.add((citation, DOMAIN.evidence, Literal(ref)))
            graph.add((citation, DOMAIN.sourceDigest, Literal(source)))
    for claim in document["claims"]:
        kind, ref = claim["type"], claim["evidence"]
        node = URIRef("urn:qualitylab:claim:" + claim["id"])
        graph.add((node, RDF.type, DOMAIN.Claim))
        graph.add((node, RDF.type, DOMAIN[kind.capitalize()]))
        graph.add((node, DOMAIN.sourceDigest, Literal(sources[ref])))
        for field in (*FIELDS, "disposition"):
            if claim[field]:
                graph.add((node, DOMAIN[field], Literal(claim[field])))
        if context:
            graph.add((node, RDF.type, DOMAIN.ScopedClaim))
            graph.add((node, DOMAIN.context, scope))
            graph.add((node, DOMAIN.source, references[ref]))
            scoped_endpoints(graph, node, claim, context, scope)
    return graph


def query_graph(graph, scoped):
    shapes = Graph().parse(RESOURCES / "shapes/domain.shacl.ttl", format="turtle")
    conforms, _, _ = validate(graph, shacl_graph=shapes, do_owl_imports=False)
    if not conforms:
        raise ValueError("Domain constraints failed")
    # Closure supplies only inventory categories. It never promotes an observation
    # or adds an inferred fact to asserted evidence, its digest, or the Turtle.
    result = graph
    if scoped:
        result = graph + Graph()
        for category in (DOMAIN.Concept, DOMAIN.State, DOMAIN.Role):
            result.add((category, RDFS.subClassOf, DOMAIN.Declaration))
        for category in (DOMAIN.Relationship, DOMAIN.Attribute, DOMAIN.Workflow):
            result.add((category, RDFS.subClassOf, DOMAIN.Relation))
        DeductiveClosure(OWLRL_Semantics).expand(result)
    queries = {}
    pair = "?claim ?answer"
    patterns = {
        "inventory": (pair, "?claim d:type ?answer"),
        "exceptions": (pair, "?claim d:exception ?answer"),
        "observations": (pair, "?claim d:disposition 'observed' ; d:subject ?answer"),
    }
    if scoped:
        # Projection order is fixed. Gaps are uncited sources, never denials.
        patterns.update({
            "concepts": (pair, "?claim a d:Declaration ; d:subjectRef ?answer"),
            "relations": ("?claim ?left ?predicate ?right",
                          "?claim a d:Relation ; d:subjectRef ?left ; d:predicate ?predicate ; d:valueRef ?right"),
            "constraints": ("?claim ?left ?predicate ?value",
                            "?claim a d:Rule ; d:subjectRef ?left ; d:predicate ?predicate ; d:value ?value"),
            "citations": ("?claim ?evidence ?hash",
                          "?claim d:source ?ref . ?ref d:evidence ?evidence ; d:sourceDigest ?hash"),
            "gaps": ("?source ?evidence",
                     "?source a d:Source ; d:evidence ?evidence . FILTER NOT EXISTS { ?accepted d:source ?source }"),
        })
    for name, (columns, pattern) in patterns.items():
        rows = result.query(f"PREFIX d: <urn:qualitylab:domain:> SELECT {columns} "
                            f"WHERE {{ {pattern} }} ORDER BY {columns}")
        queries[name] = [[str(v) for v in row] for row in rows]
    return queries


def compile_domain(document):
    graph = compile_graph(document)
    queries = query_graph(graph, "context" in document)
    triples = sorted(graph.serialize(format="nt").splitlines())
    return {"version": 1, "status": "validated", "recordCount": len(document["claims"]),
            "graphDigest": hashlib.sha256("\n".join(triples).encode()).hexdigest(),
            "queries": queries, "turtle": graph.serialize(format="turtle")}
