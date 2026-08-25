# Prompt Optimizer deterministic kernel

English | [中文](README.zh.md)

This Python 3.11+ source package owns durable Study facts, Controller Lease generations, the Hypothesis Ledger, Candidate and Evaluation identities, hard-budget counters and reservations, idempotent action audits, a private content-addressed Artifact Store, the deterministic `static-v1` Screen worker, the model-backed `selection-v1` evaluator protocol, and the blind observation read used by the Harness capability. It uses standard-library `sqlite3` and exposes a versioned, single-request JSON protocol over stdin/stdout.

Bootstrap is a trusted human or deployment operation:

```sh
PYTHONPATH=python/prompt-optimization/src python3 -m prompt_optimizer_kernel bootstrap --database .prompt-optimizer/studies.db --artifact-root .prompt-optimizer/artifacts --seed examples/prompt-optimizer/study.seed.json
```

The Harness Provider invokes `rpc`; an autonomous model never selects the executable, module root, database, Artifact Store root, seed file, working directory, Harness Session identity, Goal identity, Lease identity, worker command, or filesystem path. `observe` accepts trusted Session and Goal facts from the Provider and returns caller-relative Controller status, aggregate metrics, failure clusters, hypothesis summaries, Candidate frontier identities, durable Evaluation summaries, used/reserved/remaining hard-budget counters, dynamically derived action authority, and opaque Artifact references. After assembling that public value, the Store reads protected canaries only to reject any literal leak; protected rows are never projected.

`controller_lease` commits one atomic `acquire`, `transfer`, or `release` action under `BEGIN IMMEDIATE`. The transaction checks idempotent replay, Study revision, lifecycle eligibility, Session and Goal identity, current ownership, and monotonic generation before persisting the Lease action and incrementing the Study revision. Every Study has at most one active Lease. A fork or unrelated Session observes `held_by_other`; a resumed process using the same Session and Goal identities remains `owned`.

`hypothesis` commits one atomic `propose`, `revise`, or `retire` action under `BEGIN IMMEDIATE`. The transaction requires the calling Session and active Goal to own the active Controller Lease and validates structure, references, lifecycle, idempotency, and revision. The action audit records the authorizing Lease id and generation. Natural-language statements receive bounded structural checks, not semantic proof.

`experiment` accepts `materialize_candidate`, `screen_candidate`, and `evaluate_candidate`. Candidate materialization uses two immediate transactions around Artifact I/O: it prepares a hash-only action, atomically writes exact UTF-8 Prompt bytes while rejecting symbolic links, Windows reparse points, non-private objects, identity changes, and hash or size mismatches, then commits Candidate metadata, lineage, Artifact scope, one `candidates` unit, and the next revision. Matching idempotent retries resume or replay the action without double spending.

A Screen request validates the Candidate, evidence, Controller, revision, profile, and available `episodes` budget in one immediate transaction, then creates one durable Evaluation Run, first attempt, action audit, and reservation while moving the Study to `job_running`. `evaluation_execute` reads Candidate content through the private Artifact Store and derives deterministic structural metrics. A Selection request additionally requires a completed Screen, freezes checkpoint/Candidate Prompt references, the trusted manifest hash, evaluator route, output-token cap, and optional reasoning effort, requires target and guard coverage, and atomically reserves `episodes`, `model_calls`, and `selection_samples`. The private `evaluation_work` RPC returns one bounded shared request plus missing deterministic call coordinates; `evaluation_record_call` stores each accepted output and commits its model-call and sample-arm budget units in the same transaction. `evaluation_score` calculates deterministic paired boundary-F1 aggregates from durable calls. `evaluation_bind` attaches the process-local Harness Job before execution. Completed `evaluation_settle` rejects extra result fields, recomputes canonical Screen or Selection evidence from Kernel-owned inputs, persists the evidence Artifact, and commits remaining reservations. Cancellation or failure preserves committed call usage and releases only unconsumed units. `evaluation_abandon` releases a prepared reservation when Job admission or binding cannot complete. `evaluation_recover` increments the attempt for a recoverable non-terminal Run without creating another Run, reservation, or completed call.

SQLite `user_version` is 7. This pre-release package does not migrate older databases; trusted deployment must bootstrap a new database.

Run the standard-library tests from this directory:

```sh
PYTHONPATH=src python3 -m unittest discover -s tests -v
```

## Known limitations

- Text checks establish bounded, non-trivial structure; they do not prove the semantic falsifiability or research quality of hypotheses or Candidate Prompts.
- `static-v1` checks deterministic Prompt structure; `selection-v1` runs paired model calls on trusted non-protected samples. Neither profile reads protected data or performs Gate or promotion decisions.
- Controller Leases have no timeout, heartbeat, automatic failover, or reconciliation with a Session Event missing after a successful Controller commit.
- Recovery requires the Harness Provider to establish that the process-local Job is absent; the Kernel cannot inspect the Job registry itself.
- Completion certificates and Goal completion policy are absent.
