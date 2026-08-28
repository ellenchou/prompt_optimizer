# Agent Note: Autonomous multi-round continuation and exhaustion certificates

Status: implemented

English | [中文](2026-08-27-autonomous-multi-round-exhaustion-certificate.zh.md)

## Problem

A continuation directive records an Agent's next research strategy but does not by itself schedule another reasoning round. The development composition therefore stopped after one unsuccessful Episode even when the Study retained enough hard budget for another complete Candidate funnel. Conversely, accepting `mark_exhausted` as an Agent assertion would let the model terminate a Goal while deterministic work remained affordable.

The generic Goal Round Driver cannot embed Prompt Optimization lifecycle rules. It must remain reusable by letting capability-specific policies defer continuation while external work is pending, block continuation when intervention is required, and wake the same Agent when authoritative state changes.

## Decision

SQLite schema version 18 and Observation schema version 12 include a separate hard-budget exhaustion terminal path. The Kernel derives the minimum resources for the smallest valid complete Episode from trusted Candidate, Top-K, Screen, opt_val, dev, and protected configuration. The calculation includes Candidate materialization, every required Evaluation, paired model calls, stage sample arms, one Gate request, and one protected run. Remaining budget is always `hard_limit - used - reserved`.

`mark_exhausted` is valid only for a settled unsuccessful Episode, after every other Episode is terminal, when at least one required hard resource cannot fund that complete funnel. If the funnel still fits, the Kernel returns `EXHAUSTION_NOT_PROVEN`; if another non-exhaustion directive is requested after the budget becomes insufficient, it returns `EXHAUSTION_REQUIRED`. A valid request atomically records the directive, moves the Study to `exhausted`, increments its revision, and inserts one exhaustion Completion Certificate.

The exhaustion Certificate binds the Study revision, directive, source Episode and Hypothesis, deterministic reason codes, insufficient budget names, exact Session, Goal, and objective hash, an exhaustion-summary hash, the complete budget-audit hash, and the Artifact-manifest hash. Insufficient names come from the complete Study hard-budget counters, including `candidates`, rather than the narrower Evaluation reservation names. The private exhaustion summary also hashes each required and remaining budget amount, but public projections expose only reason codes, insufficient budget names, and audit hashes. Authorization rebuilds either the promotion Certificate or exhaustion Certificate from authoritative rows and rejects missing, ambiguous, stale-objective, cross-terminal, or tampered proof.

`@deepseek-ai/dsh-goal-round-driver` exposes the scoped `goal-round/admit` waterfall with `allow`, `defer`, and `block` results, plus `goal-round/wake`. Admission runs before reservation and the driver rechecks the exact live Agent, Goal identity, revision, phase, activation, competing input, and durability state after every await. `defer` consumes no Goal Round and requires an external wake; `block` records the policy-owned blocker through the Goal service.

`@deepseek-ai/dsh-prompt-optimization-autonomy-policy` observes one configured Study before each automatic Goal Round. It defers while Controller ownership is unbound or a live Evaluation Job exists, blocks foreign ownership, observation failures, missing terminal Certificates, non-actionable state, and a protected Gate rejection for the exact Goal revision, and otherwise allows the Agent to choose among current executable actions. Prompt Optimization commits and Evaluation settlements wake deferred admission. A missing recorded Job makes recovery executable instead of deferring. Promotion and exhaustion Certificates each allow one final Round for `get_goal` and certificate-authorized completion.

The development headless and Web compositions mount the generic driver and the autonomy policy without changing `agent-loop` or introducing a fixed optimization workflow. Each Goal Round starts from a fresh Kernel observation; the model chooses the next atomic mutation, and asynchronous Evaluation completion returns through the existing Job path. A protected Gate remains a one-shot human approval. Rejection blocks automatic retry for the exact Goal revision; a later human Goal edit or resume creates a new revision and permits another governed attempt.

## Verification

Python tests cover minimum-funnel arithmetic, reservation-aware insufficiency, premature exhaustion rejection, mandatory exhaustion, active-Episode rejection, atomic directive and Certificate persistence, rollback, idempotent replay, public redaction, authoritative rebuild, tamper detection, and Goal completion authorization for both terminal outcomes. TypeScript tests cover the Certificate union, strict wire parsing, directive output, Web rendering, completion policy acceptance, Goal Round admission races, deferred wake, stale Agent and Goal rejection, Job correlation, Gate-rejection fencing, Loader composition, and package invariants.

The keyless headless scenario runs the complete two-Candidate funnel across sequential Goal Rounds and reaches revision 22 with Certificate-authorized Goal completion. The browser composition uses the same autonomous continuation, pauses only for the protected approval, reconstructs the full transcript after reload, and keeps protected inputs, outputs, metrics, evidence, and internal exhaustion requirements out of the UI. A credentialed real-model run imported 30 opt_train, 30 opt_val, 20 dev, and 15 protected records from the original dataset, preserved the exact starting Prompt bytes, and let the model choose two three-Candidate Episodes from fresh aggregate observations. All six authoritative Screens completed and were deterministically rejected; one failed Screen resumed as attempt 2 with the same Run and completed checkpoints. The Kernel issued a revision-32 exhaustion Certificate for the depleted `candidates` counter, and the bound resumed Session observed that Certificate and completed the exact Goal. The Session log contains the model-originated tool choices, while SQLite, 23 content-addressed Artifacts, aggregate metrics, Certificate hash, and Goal events independently verify the result without exposing private records.

## Alternatives considered

**Let the model decide that budget is exhausted.** Rejected because the Agent can reason about research value but cannot own hard-budget truth or Goal termination. The Kernel must prove that no smallest complete funnel fits.

**Execute the directive's next action inside the Kernel or tool.** Rejected because that would combine strategic transitions and recreate a fixed workflow. The directive remains a durable decision; a later Goal Round observes current facts and selects a separate action.

**Add Prompt Optimization branches to `agent-loop`.** Rejected because the generic loop does not own Study, Job, budget, Gate, or Certificate semantics. Scoped admission and wake events keep those rules in plugins.

**Poll deferred Studies on a timer.** Rejected because Controller and Evaluation changes already have authoritative events. Event-driven wake avoids idle model requests and timing-dependent behavior.

**Automatically retry a rejected protected Gate.** Rejected because approval denial is a human governance decision. The exact Goal revision remains blocked until a human explicitly edits or resumes it.

## Consequences

The development composition can continue across unsuccessful Episodes without human round-by-round prompting and can terminate deterministically through either governed promotion or proven hard-budget exhaustion. Every strategic mutation remains Agent-selected, every Evaluation remains a durable recoverable Job-backed protocol, and both terminal outcomes require a tamper-checked Certificate before the Harness Goal can complete.

Automatic continuation adds retained Goal Round prompts and therefore consumes the configured `maxGoalRounds`; hard resources remain independently enforced by the Kernel. The autonomy policy currently governs one configured Study per instance, Controller transfer remains human-operated, and the repository still does not publish a product-level Prompt Optimizer Preset or opt-in Bundle.
