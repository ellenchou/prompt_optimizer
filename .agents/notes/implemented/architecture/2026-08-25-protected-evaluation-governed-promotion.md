# Agent Note: Protected Evaluation and governed promotion

Status: implemented

English | [中文](2026-08-25-protected-evaluation-governed-promotion.zh.md)

## Problem

Selection evidence helps the Agent choose a finalist, but it cannot authorize deployment because the same research loop can adapt to every model-visible result. The final decision needs an independent protected dataset, deterministic thresholds, hard budget accounting, durable Job recovery, and a promotion commit that the model cannot forge or partially apply. Human approval must occur before any protected work or reservation, while the Web experience still needs enough aggregate state to explain the outcome without exposing protected metrics or evidence.

## Decision

The Python Prompt Optimization Kernel owns protected manifests and samples, protected Evaluation Runs, evaluator-call checkpoints, Gate decisions, promotions, and their budget facts. SQLite schema version 16 stores `protected_manifests`, `protected_samples`, `gate_decisions`, and `promotions` beside the existing Evaluation and reservation ledgers. The private content-addressed Artifact Store keeps the canonical protected manifest and protected Evaluation evidence. Opening an older database fails under the repository's pre-release schema policy.

`ctx.promptOptimization.requestGate(agent, request)` and the `gate` RPC accept one revision-fenced request for the sole `gate_ready` Candidate backed by an eligible independent-dev finalist decision. The request contains only Study and Candidate identity, an idempotency key, in-Study aggregate evidence references, and a non-sensitive rationale. The exact live Agent supplies the trusted Harness Session, active Goal, and evaluator route. The model cannot submit a protected manifest, sample, expected output, evaluator override, threshold, decision, or promotion instruction.

The Kernel validates the active Controller Lease, Goal phase, Study revision, `gate_ready` lifecycle, exactly one finalist, Candidate identity and status, evidence scope, absence of another active Evaluation or promotion, Artifact integrity, the single trusted protected manifest, and remaining `gate_requests`, `protected_runs`, and `model_calls`. One `BEGIN IMMEDIATE` transaction creates the durable protected Evaluation Run and first attempt, freezes checkpoint/Candidate Prompt identities, protected manifest identity, evaluator configuration, sample and repeat counts, reserves all three resources, moves the Study to `job_running`, and increments the revision before external work starts. Identical retries replay the stored action; conflicting reuse of an idempotency key fails closed.

## Approval and authority

`@deepseek-ai/dsh-prompt-optimization-gate-policy` listens on `tools/pre-execute` and returns a one-shot `ask` decision only for `prompt_optimization_request_gate`. The Tool Runtime resolves approval before the Tool body invokes `requestGate()`. Rejection, cancellation, or an unavailable approval channel therefore creates no Kernel action and reserves no Gate, protected-run, or model-call budget. The policy is stateless and delegates every unrelated Tool call through `next()`.

Approval authorizes one request, not a reusable grant. Kernel validation remains authoritative after approval, so stale revision, foreign Controller, changed finalist, exhausted budget, another active Evaluation, or invalid evidence still fails. Human approval does not expose or choose the evaluator, protected dataset, thresholds, or promotion result.

## Protected execution and recovery

The Local Provider reuses the durable Evaluation Job lifecycle. It binds the process-local Harness Job before dispatch, obtains bounded private work from the Kernel, executes paired checkpoint and Candidate calls through the exact Agent's `ctx.llm` route, and records each accepted output in private `evaluation_call_results`. Before each call it appends `prompt-optimization/protected-evaluation-llm-request`, containing only opaque Artifact identities, deterministic call coordinates, frozen evaluator settings, and Prompt hashes needed to reconstruct the request without raw protected inputs or outputs.

A protected Gate reserves one `gate_requests`, one `protected_runs`, and `2 × repeat_count` `model_calls`. Once the approved request reaches the Kernel, `gate_requests` is committed even if Job publication fails. Pre-publication abandonment releases the protected run and every unspent model call. A failure after Job binding commits the protected run, preserves completed model-call charges, and releases only unspent calls. Explicit recovery preserves the Evaluation Run, reservation, frozen evaluator route, and completed calls, increments the attempt, and dispatches only missing calls. It cannot create another Gate request or duplicate a reservation.

## Decision and promotion

The Kernel parses all durable protected outputs and computes paired target, guard, and overall metrics using the same deterministic scorer as Selection. A deployment-owned `ProtectedGatePolicy` applies minimum overall, target, and guard deltas plus a maximum parse-failure count in a fixed order. The resulting `pass` or `veto`, stable reason code, repeat count, and private evidence hash form the canonical Gate decision; the Provider cannot submit its own metrics, evidence, decision, or promotion flag.

A completed pass commits the remaining budgets, Gate decision, one `promotions` row, one Completion Certificate, Candidate `promoted` status, promoted Prompt Artifact identity, and Study `completed` revision in one SQLite transaction. A completed veto commits the decision and budgets, marks the Candidate `vetoed`, creates no promotion, and returns the Study to `exploring`. The public decision hash binds the private evidence without exposing its metrics or Artifact reference. Invariants require the completed Study, pass decision, promoted Candidate, promotion row, Run identity, Prompt hash/reference, decision hash, and promoted revision to agree.

## Public projection

Observation schema version 11 includes redacted protected Evaluation summaries, an optional promotion summary, and an optional public Completion Certificate beside CandidatePool, opt_val, dev, causal, finalist, and continuation facts. The protected Gate launch action exposes sample and repeat counts plus the frozen evaluator provider/model. A protected Observation summary exposes Run and Candidate identity, `protected-v1`, status, attempt, budget settlement, pass/veto, stable reason code, decision hash, and whether promotion occurred. It omits the protected manifest identity, inputs, expected outputs, per-call outputs, aggregate metrics, evidence reference, thresholds, worker diagnostics, and paths. Protected Tool settlement and Harness Job output use the same redacted decision field set.

The Web plugin remains replay-only. It renders the approved Gate request, Job correlation, protected decision, promotion identity, and budget effects from persisted Tool and Session records. It neither reads SQLite or the Artifact Store nor offers browser-side Gate, promotion, or Job-control actions. The Agent remains the sole strategic router: opt_val Selection returns control, the Agent requests Pareto selection and independent dev validation, re-observes `gate_ready`, chooses whether to request the Gate, waits for the returned Job only when blocked, and re-observes after settlement.

## Verification

Python tests cover protected manifest normalization and integrity, sole-finalist and lifecycle checks, exact reservation arithmetic, approval-independent Kernel validation, pass and veto decisions, private evidence hashing, atomic promotion, public redaction, admission abandonment, bound-run failure, partial-call accounting, idempotent replay, stale attempts, and recovery that reuses completed calls and reservations. TypeScript tests cover strict Gate request/action/settlement parsing, public invariants, exact live Agent and Goal binding, approval-before-dispatch policy behavior, Job bind-before-worker, settlement-before-terminal, malformed promotion rejection, event redaction, and Web projection.

The assembled keyless and snapshot scenario runs attach → hypothesis → bounded CandidatePool → two opt_train Screens → Top-K → two K=3 opt_val Evaluations → Pareto → K=3 independent dev → approved protected Gate through revision 22. It verifies six Evaluation Jobs, all configured resource reservations, private evaluator-call rows, one deterministic Gate decision, one atomic promotion on the passing fixture, independently hashed Artifacts, and absence of protected samples, expected outputs, per-call outputs, metrics, and evidence from model-visible and Web output. The credentialed real-model scenario accepts only evidence-grounded unsuccessful branches with a durable continuation directive or a protected promotion.

## Alternatives considered

**Use Selection evidence as the promotion decision.** Rejected because an adaptive Agent can observe Selection results and tune against them. Protected evidence must remain independent of the research loop.

**Ask for approval after reserving or starting protected work.** Rejected because denial would still consume scarce budget or expose protected execution side effects. The Tool Runtime asks before the service call.

**Expose protected aggregate metrics or evidence references.** Rejected because repeated aggregate feedback can leak properties of the protected set and turn the Gate into another optimization signal. Public output contains only the decision and its opaque hash.

**Let the model choose thresholds, evaluator settings, or promotion.** Rejected because those values determine governance rather than research strategy. Deployment configuration and deterministic Kernel policy own them.

**Run the Gate synchronously inside the Tool call.** Rejected because model evaluation is long-running and requires cancellation, process ownership, durable checkpoints, and crash recovery. Harness Jobs provide lifecycle coordination while SQLite remains authoritative.

**Automatically request the Gate after Selection.** Rejected because Gate entry is a strategic, costly, human-approved action. Returning control after Selection preserves one mutation per model call and keeps the Agent rather than a hidden workflow as the router.

## Consequences

A sole finalist can now cross an independently protected, human-approved decision point and become the Study's promoted Prompt through one durable, recoverable, budgeted protocol. Protected raw data, outputs, metrics, and evidence remain outside ordinary Observation, Tool results, Job output, and Web presentation, while the decision and promoted identity remain auditable.

Successful promotion also issues the Certificate described by [Promotion completion certificate and Goal policy](2026-08-26-promotion-completion-certificate-and-goal-policy.md), which can authorize `update_goal complete`. The Kernel still does not execute a directive's next action automatically. The [autonomous continuation and exhaustion decision](2026-08-27-autonomous-multi-round-exhaustion-certificate.md) schedules a later Agent round and certifies hard-budget exhaustion; a writable product Prompt Optimizer preset or Bundle remains unpublished.
