# Prompt Optimizer deterministic kernel

English | [中文](README.zh.md)

This Python 3.11+ source package owns durable Study facts, the Hypothesis Ledger, the idempotent mutation-action audit log, and the blind observation read used by the Harness capability. It uses the standard-library `sqlite3` module and exposes a versioned, single-request JSON protocol over stdin/stdout.

Bootstrap is a trusted human or deployment operation:

```sh
PYTHONPATH=python/prompt-optimization/src python3 -m prompt_optimizer_kernel bootstrap --database .prompt-optimizer/studies.db --seed examples/prompt-optimizer/study.seed.json
```

The Harness Provider invokes `rpc`; an autonomous model never selects the executable, module root, database, seed file, or working directory. `observe` returns aggregate metrics, failure clusters, hypothesis summaries, hard-budget counters, dynamically derived action authority, and opaque artifact references. After assembling that public value, the Store reads protected canaries only to reject any literal leak; protected rows are never projected.

`hypothesis` commits one atomic `propose`, `revise`, or `retire` action under `BEGIN IMMEDIATE`. The transaction performs idempotent replay lookup, revision and lifecycle checks, structural text validation, cluster and artifact-scope checks, ledger mutation, canonical request/result audit persistence, and a one-step revision increment. Every operation requires a caller-owned hypothesis id, evidence references, and rationale. `propose` and `revise` additionally require a statement, rejection condition, and target clusters; `retire` records the explicit `retired` status and rejects replacement fields.

SQLite `user_version` is 2. This pre-release package does not migrate version 1 databases; opening an older schema fails and trusted deployment must bootstrap a new database.

Run the standard-library tests from this directory:

```sh
PYTHONPATH=src python3 -m unittest discover -s tests -v
```

## Known limitations

- Text checks establish bounded, non-trivial structure; they do not prove the semantic falsifiability or scientific quality of natural-language claims.
- Hypothesis commits persist the ledger only; there is no Controller Lease, Harness Session/Goal binding, experiment execution, Candidate materialization, budget debit, promotion, or recovery method.
