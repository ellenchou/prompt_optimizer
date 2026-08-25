# @deepseek-ai/dsh-prompt-optimization-local

English | [中文](README.zh.md)

Local Service Provider for [`ctx.promptOptimization`](../prompt-optimization/README.md). It requires `ctx.agents`, `ctx.goals`, `ctx.jobs`, `ctx.llm`, and `ctx.subprocess`; every public operation requires the exact live Agent, rejects a stale registry object, reads the current Goal, and supplies the resulting Session id, Goal id, and Goal phase to the repository-owned Python Kernel. Model and command inputs cannot provide or override those identities.

The Provider validates complete versioned JSON responses with strict Zod schemas, binds returned Study, operation, revision, Candidate, Evaluation, Job, Artifact, and frozen evaluator fields to the originating request, and maps wire fields into Service Definition types. Before emitting a terminal Evaluation, it also binds the deterministic settlement identity, revision transition, per-resource accounting, and completed metrics and evidence to the prepared action and canonical worker result. `observe()` returns caller-relative Controller state, Candidate frontier, durable Evaluation summaries, and budget reservations without Prompt content or protected data. Controller commits retain one `prompt-optimization/controller-change` Session Event per action; each bound Evaluation attempt retains one `prompt-optimization/evaluation-job` event correlating its durable Run with the process-local Job. Before each Selection dispatch, `prompt-optimization/evaluation-llm-request` records deterministic call coordinates, Artifact references, template identity, frozen evaluator settings, and Prompt hashes without raw samples, expected outputs, or model output.

Candidate materialization remains synchronous. `screen_candidate` reserves one `episodes` unit and runs the closed Python `static-v1` worker. `evaluate_candidate` requires a completed Screen, freezes the live Agent's provider, model, output-token cap, and optional reasoning effort, reserves `episodes`, `model_calls`, and `selection_samples`, and runs paired checkpoint/Candidate calls through `ctx.llm` against the Kernel-owned trusted Selection manifest. Shared Selection work uses a separate bounded RPC response limit; malformed call plans fail before dispatch. Evaluator output must be text-only and no larger than 131072 UTF-8 bytes. Each accepted result is persisted privately and its acknowledgement hash is checked before continuing, so recovery reuses completed calls and executes only missing work. The Kernel derives canonical success metrics and evidence from its own durable inputs rather than accepting Provider claims. Each durable call commits its model-call and sample-arm usage; later cancellation, timeout, or worker failure keeps that charge and releases only unused reservations. Provider disposal does not cancel an accepted Job, because the Job lifecycle owns work after publication.

`recoverEvaluation()` starts another attempt only when the durable run is recoverable and the Session-recorded process-local Job is absent or terminal. It retains the original Evaluation Run and reservation. A matching active Job produces `EVALUATION_ALREADY_RUNNING`; a replayed running action whose Job disappeared or ended recovery-required produces `EVALUATION_RECOVERY_REQUIRED` until an explicit recovery request is made.

Within one live Provider instance, idempotent replay does not emit a second committed-action capability event. Restarted providers may re-emit capability events, so consumers deduplicate by stable action or settlement identity; durable Controller and Evaluation Job Session Events remain unique across retries.

Deployment configuration owns `pythonExecutable`, `kernelRoot`, `databasePath`, `artifactRoot`, optional `seedFile`, normal and Selection-work RPC output limits, `evaluationTimeoutMs`, and the default Selection output-token cap. `artifactRoot` is the authoritative private content-addressed store for checkpoint and Candidate Prompt bytes, trusted Selection manifests, and aggregate Evaluation evidence. SQLite retains identity, lineage, hash, reference, size, budget, and audit metadata. Candidate Prompt text is also retained in Session Tool arguments because it is a model-visible input; worker diagnostics and local paths do not cross the capability boundary.

## Model Experience

### Local observation and commit provider

#### What the model sees

Nothing directly. `ctx.promptOptimization` returns strict values to Consumers and does not register prompt text or tool schemas. Controller Session, Goal, and Lease identities, Artifact Store paths, worker stderr, and protected data stay outside model arguments and results.

#### Token effect

No direct token cost. The model-facing Consumer owns result rendering and retention.

#### KV Cache effect

No direct invalidation. Provider health, bootstrap, SQLite access, Artifact I/O, subprocess lifecycle, and Job settlement are model-hidden.

## Known Limitations and Deferred Work

- **The transport creates one local process per RPC or worker invocation** — a persistent worker may reduce latency later but must preserve cancellation, output bounds, and fail-closed validation.
- **SQLite schema version 7 has no migration** — this pre-release Provider rejects every older database and requires trusted re-bootstrap.
- **Session Event and SQLite commits are separate durability steps** — a process failure after a Controller commit but before Session append requires later reconciliation work.
- **Recovery is explicit and process-local Job lookup is best-effort** — the durable Kernel Run remains authoritative, but the Provider does not automatically restart an absent Job.
- **Evaluation stops before protected data** — `selection-v1` is available, but protected evaluation, Gate, promotion, and completion remain deferred.
- **The Provider requires a compatible Python 3.11+ runtime** — remote and packaged-runtime Service Providers are deferred.
