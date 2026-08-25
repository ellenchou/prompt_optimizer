"""Command-line entry point for trusted bootstrap and local JSON RPC."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from .protocol import serve_once
from .store import KernelError, StudyStore


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="prompt-optimizer-kernel")
    commands = parser.add_subparsers(dest="command", required=True)
    rpc = commands.add_parser("rpc", help="serve one JSON request on stdin")
    rpc.add_argument("--database", required=True)
    rpc.add_argument("--artifact-root", required=True)
    bootstrap = commands.add_parser("bootstrap", help="create a study from a trusted seed")
    bootstrap.add_argument("--database", required=True)
    bootstrap.add_argument("--artifact-root", required=True)
    bootstrap.add_argument("--seed", required=True)
    observe = commands.add_parser("observe", help="inspect one blind observation as a human")
    observe.add_argument("--database", required=True)
    observe.add_argument("--artifact-root", required=True)
    observe.add_argument("--study-id", required=True)
    observe.add_argument("--expected-revision", type=int)
    evaluate = commands.add_parser("evaluate", help="run one prepared Candidate screen")
    evaluate.add_argument("--database", required=True)
    evaluate.add_argument("--artifact-root", required=True)
    evaluate.add_argument("--study-id", required=True)
    evaluate.add_argument("--evaluation-run-id", required=True)
    return parser


def main() -> int:
    """Dispatch the source-checkout CLI."""

    args = _parser().parse_args()
    if args.command == "rpc":
        return serve_once(args.database, args.artifact_root, sys.stdin, sys.stdout)
    try:
        with StudyStore(args.database, args.artifact_root) as store:
            if args.command == "bootstrap":
                seed = json.loads(Path(args.seed).read_text(encoding="utf-8"))
                result = store.bootstrap(seed)
            elif args.command == "evaluate":
                result = store.run_screen_evaluation(args.study_id, args.evaluation_run_id)
            else:
                result = store.observe(args.study_id, args.expected_revision)
    except (OSError, json.JSONDecodeError, KernelError) as error:
        if isinstance(error, KernelError):
            payload = {"ok": False, "error": {"code": error.code, "message": error.message}}
        else:
            payload = {"ok": False, "error": {"code": "INVALID_INPUT", "message": "input cannot be read"}}
        print(json.dumps(payload, ensure_ascii=False, sort_keys=True))
        return 1
    print(json.dumps({"ok": True, "result": result}, ensure_ascii=False, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
