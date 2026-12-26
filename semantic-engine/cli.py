"""Private JSON stdin/stdout bridge; no project paths or arbitrary query accepted."""
import json
import sys


def main():
    try:
        if sys.argv[1:] == ["--domain"]:
            from domain import compile_domain as compile_document
        else:
            from compiler import compile_document
        # Limit input size, do not print untrusted document or validation details to logs.
        raw = sys.stdin.buffer.read(32 * 1024 * 1024 + 1)
        if len(raw) > 32 * 1024 * 1024:
            raise ValueError("input exceeds limit")
        result = compile_document(json.loads(raw))
        print(json.dumps(result, ensure_ascii=False, separators=(",", ":")))
        return 0
    except ImportError:
        print("Semantic dependencies missing; install semantic-engine/requirements.txt", file=sys.stderr)
    except Exception as exc:  # Fail closed; never return a partially validated graph.
        print(f"Semantic compilation failed ({type(exc).__name__})", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
