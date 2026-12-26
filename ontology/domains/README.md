# Domain claims

Each opt-in M2 attempt writes a separate private graph in the evidence project. Classes and predicates are constrained by the [domain compiler](../../semantic-engine/domain.py) and the [domain shape](../shapes/domain.shacl.ttl). Provenance maps local evidence identifiers to reviewed source digests. Only supported declarations and observed workflow edges enter the graph. Unknown evidence is an unresolved question. No target-specific terms or defect-derived patterns belong in this package.

See [M2 discovery](../../docs/M2_DISCOVERY.md) for the source policy, acceptance contract and report format.
