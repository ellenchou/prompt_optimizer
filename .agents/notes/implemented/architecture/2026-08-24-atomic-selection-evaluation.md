# Agent Note: Atomic Selection Evaluation and private call checkpoints

Status: implemented

English | [中文](2026-08-24-atomic-selection-evaluation.zh.md)

## Problem

A successful `static-v1` Screen proves only bounded Prompt structure. Autonomous Prompt Optimization also needs non-protected quality evidence that compares one Candidate with the current checkpoint on the same trusted samples. Letting the Agent read those samples or evaluator outputs would break blinded research, while dispatching model calls before reserving every consumed resource could oversubscribe the Study. A process crash after some calls complete must not charge or repeat the whole Evaluation when durable results already exist.

## Decision

The Python Kernel owns Selection dataset identity, private samples, Evaluation identity, call checkpoints, deterministic scoring, and budget truth. SQLite schema version 7 stores one trusted non-protected Selection manifest per Study, its ordered samples, Selection fields on durable Evaluation Runs, private `evaluation_call_results`, and resource-specific `budget_reservations`. Bootstrap writes the checkpoint Prompt and canonical manifest to the private content-addressed Artifact Store and rejects hash or metadata inconsistencies.

`evaluate_candidate` accepts only the closed `selection-v1` profile. Under one `BEGIN IMMEDIATE` transaction, the Kernel checks the exact Controller Session and active Goal, revision, lifecycle, idempotency, in-Study Candidate and evidence, a completed passing `static-v1` Screen for that Candidate, the absence of an existing Selection Run, Artifact integrity, the single trusted manifest, and sufficient hard budgets. It freezes the checkpoint and Candidate Prompt references, manifest identity, evaluator provider and model, sample count, and repeat count; creates one durable Run and first attempt; reserves one `episodes` unit, `2 × repeat_count` `model_calls`, and `2 × sample_count × repeat_count` `selection_samples`; moves the Study to `job_running`; and increments the revision before dispatch.

The Local Provider derives the evaluator provider, model, output-token cap, and optional reasoning effort from the exact live Agent configuration and passes them to preparation as trusted runtime facts. It starts the existing `prompt-optimization-evaluation` Harness Job, binds the process-local Job ID before work, and emits the same Run-to-Job Session Event used by Screen. Selection execution obtains one shared request plus only the missing deterministic call coordinates from a dedicated 2 MiB private Kernel RPC, validates the frozen identities and complete call plan before dispatch, performs one baseline and one Candidate call per repeat through `ctx.llm`, rejects reasoning, tool calls, empty responses, and outputs above 131072 UTF-8 bytes, and verifies each durable acknowledgement against the exact output hash. The evaluator configuration cannot change during recovery.

Completed evaluator outputs remain private in SQLite. Each call has a deterministic identity derived from the Evaluation Run, arm, and repeat index; an identical retry is accepted without another row, while different output under the same identity fails closed. Recovery preserves the Run, frozen inputs, reservations, and completed calls, increments the attempt, and asks only for missing calls. It does not create another Selection Run or reserve resources again.

After all calls are durable, the Kernel parses the structured segment lists and computes deterministic per-sample boundary F1 for checkpoint and Candidate arms. It requires both target and guard coverage and aggregates target, guard, and overall baseline/Candidate/delta basis-point metrics, call and sample counts, and parse failures into one content-addressed `evaluation_evidence` Artifact. Completed settlement recomputes canonical Screen or Selection evidence from Kernel-owned inputs and rejects caller-supplied metrics or Artifact claims. Before emitting the terminal event, the Local Provider binds the deterministic settlement identity, revision transition, resource totals and remaining balances, and completed metrics and evidence to the prepared action and canonical worker result. Each first durable Selection call atomically commits its `model_calls` and `selection_samples` usage. Successful settlement commits the remaining episode reservation; cancellation, timeout, or worker failure preserves completed-call charges and releases only unused units, while admission or binding failure releases every reservation.

Across Observation schema version 5, Tool results, Job output, Session Events, and the Web renderer, the public field set is limited to durable Run and Candidate identity, scope and profile, applicable frozen hashes and evaluator configuration, counts, reservation state, aggregate metrics, stable reason codes, and opaque evidence references. Before each Selection dispatch, the Provider appends `prompt-optimization/evaluation-llm-request` with Artifact references, deterministic call coordinates, request-template identity, frozen evaluator settings, and system/user Prompt hashes, so the model request is reconstructable without logging raw private inputs. Selection inputs, expected segments, evaluator Prompt text, and per-call outputs never enter the Session or Web DOM. The Store scans public observations against private Selection inputs and outputs plus protected canaries before returning them.

The Agent remains the sole strategic router. It chooses `evaluate_candidate` only after observing an executable action, receives one asynchronous Job, collects that Job once when blocked, and re-observes the Study after settlement. Selection does not automatically run protected evaluation, request a Gate, promote a Candidate, complete a Goal, or start another optimization round.

## Verification

Python tests cover trusted manifest normalization, Artifact integrity, portable-read root and shard validation, Windows reparse integration, Screen prerequisite and duplicate rejection, target/guard coverage, exact reservation arithmetic, forged or incomplete completion rejection, per-call budget commits, bounded shared work, deterministic aggregation, and recovery that returns only missing calls. Local Provider tests cover frozen evaluator settings, malformed work before dispatch, paired LLM calls, request reconstruction events, UTF-8 output limits, non-text rejection, acknowledgement hashes, settlement ordering, partial-failure accounting, Job admission rollback, active-Job rejection, same-process terminal recovery, and restart recovery. Service and Tool tests cover closed request unions, schema-version-5 observation parsing, Selection invariants, stable errors, aggregate-only typed JSON, and model guidance.

The keyless example and snapshot execute attach, hypothesis, Candidate, Screen, and Selection through the assembled Loader path to Study revision 10. They verify two Selection calls, four charged sample evaluations, committed multi-resource budgets, private call rows, deterministic `target_delta_f1_bps = 3333`, and the absence of trusted Selection inputs, expected segments, evaluator outputs, and protected canaries from Session output. The browser replay renders the same aggregate Selection evidence after reload without querying SQLite or the Artifact Store. The credentialed real-model scenario completed the same protocol through revision 10 against an OpenAI Chat Completions-compatible gateway.

## Alternatives considered

**Let the Agent read Selection samples and judge the Candidate directly.** Rejected because model-visible samples would contaminate future research decisions and erase the distinction between selection and protected evidence.

**Combine Screen and Selection in one automatic workflow.** Rejected because structural admissibility and quality comparison are separate strategic decisions, consume different resources, and have different failure evidence. Returning control after Screen preserves one mutation per Tool call.

**Rerun every evaluator call after Job loss.** Rejected because completed external work is already a durable fact. Repeating it wastes budget, can produce a different stochastic result, and obscures which attempt produced each output.

**Reserve only the episode.** Rejected because model calls and evaluated sample arms are independently scarce resources. Omitting them from atomic reservation would let concurrent Evaluations exceed their hard limits.

**Use the evaluator's self-reported aggregate score.** Rejected because the evaluator should produce bounded task outputs, not own the decision metric. Deterministic Kernel scoring keeps aggregation reproducible and independent of model prose.

## Consequences

A screened Candidate can now produce durable, paired, non-protected quality evidence against the exact checkpoint under frozen evaluator and dataset identities. Concurrent preparation cannot exceed episode, model-call, or Selection-sample budgets; completed-call charges survive later failure while unused reservations are released; and crash recovery reuses completed calls without exposing private data.

Selection adds real model cost, a private call ledger, and evaluator-output parsing failure modes. Its aggregate evidence is still not a promotion decision: protected evaluation, Gate policy, promotion, completion certificates, and autonomous multi-round continuation remain required before the development composition can become a product Prompt Optimizer.
