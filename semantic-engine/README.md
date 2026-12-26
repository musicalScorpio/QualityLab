# Optional Python semantic engine (M1)

This component is a deterministic local compiler. It does not invoke an LLM,
call an application, execute tests, access a benchmark registry, or scan an
evidence project. The existing Node.js CLI remains the entry point.

```bash
python3 -m venv .venv-semantic
.venv-semantic/bin/python -m pip install -r semantic-engine/requirements.txt
npm run test:semantic
```

On Windows use `.venv-semantic\Scripts\python.exe`. The optional interpreter can
also be selected with an absolute `QUALITYLAB_SEMANTIC_PYTHON` path.

- `compiler.py`: validate the JSON contract and relationship endpoints, construct
  RDF with stable project-scoped identifiers, attach evidence references, run
  SHACL integrity checks, then apply OWL RL on a separate in-memory graph and
  execute fixed SPARQL queries.
- `cli.py`: narrow stdin/stdout interface, no arbitrary shell command, source
  paths, user-selected queries or remote RDF imports.
- `requirements.txt`: pinned direct optional dependencies (RDFLib, OWL RL,
  pySHACL and JSON Schema).
- `tests/`: synthetic compiler tests for determinism, integrity and rejection.
- `../src/semantic/`: thin JavaScript adapter, read-only input and baseline capture.

The process operates in a temporary working directory with a minimal environment.
It is trusted local code, not a security sandbox. The graph can contain sensitive
application information and inherits the evidence project's access restrictions.

Run the additional M1.1 developer evaluation gates using `npm run test:semantic:eval`
from the repository checkout. See [semantic evaluations](../semantic-evals/README.md).
