# Agent Note: Promotion completion certificate and Goal policy

Status: implemented

English | [中文](2026-08-26-promotion-completion-certificate-and-goal-policy.zh.md)

## Problem

A protected Gate pass and atomic Candidate promotion prove that the deterministic Study reached its successful terminal state, but the generic Harness Goal service cannot infer that result from assistant prose or mutable process state. Allowing `update_goal complete` without a durable proof would let the model end the Goal after an incomplete, failed, foreign, or stale optimization run. The proof must bind the exact Session, Goal objective, deterministic terminal evidence, budget audit, and Artifact inventory without exposing protected data.

## Decision

SQLite schema version 16 stores promotion Certificates in `completion_certificates` and hard-budget exhaustion Certificates in `exhaustion_certificates`. The Kernel creates a promotion Certificate in the same `BEGIN IMMEDIATE` settlement transaction as the passing Gate decision, promotion, Candidate status, budget settlement, and Study revision. It creates an exhaustion Certificate in the same directive transaction that proves the minimum complete funnel no longer fits, records `mark_exhausted`, and moves the Study to `exhausted`. Certificate creation does not increment the Study revision again, and one Study cannot carry both terminal outcomes.

The promotion Certificate binds the terminal Study revision, promoted Candidate and protected Evaluation Run, Harness Session and Goal identity, SHA-256 of the exact Goal objective frozen before protected evaluation, public metrics-summary hash, protected decision hash, budget-audit hash, and Artifact-manifest hash. Promotion validation follows the passing Gate referenced by the promotion; retained historical veto decisions do not invalidate that proof.

The exhaustion Certificate binds the terminal Study revision, directive, source Episode and Hypothesis, deterministic reason codes and insufficient budget names, the same Session, Goal, objective, budget, and Artifact identities, and an exhaustion-summary hash. Its private summary includes the minimum-funnel required and remaining amounts, while public Observation and Tool output omit those rows. The [autonomous continuation and exhaustion decision](2026-08-27-autonomous-multi-round-exhaustion-certificate.md) owns the proof criteria and scheduling behavior.

Both private canonical Certificate bodies use stable JSON and SHA-256 to define `certificate_sha256` and `completion-certificate-<sha256>`. Public projections omit Harness Session identity, canonical payload JSON, private requirement rows, protected metrics, samples, outputs, manifests, evidence references, and filesystem paths.

`PromptOptimizationService.authorizeGoalCompletion(agent, request)` derives the exact live Session, Goal phase, Goal revision, and objective hash from the supplied Agent. The Local Provider sends only those trusted values to `goal_completion_authorization`. The Kernel selects exactly one matching Certificate across both terminal tables, rebuilds every authoritative hash from current persisted rows and Artifact metadata, checks the stored canonical payload and identity, and rejects missing, ambiguous, stale-objective, cross-terminal, or tampered proof with stable errors.

`@deepseek-ai/dsh-prompt-optimization-policy` listens on `tools/pre-execute` and intercepts only `update_goal` calls whose action is `complete`. It asks the Provider to revalidate the current Goal before allowing the ordinary Goal Tool and later policies through `next()`. It delegates unrelated tools, non-completion Goal updates, and valid completion. Missing Agent authority, unavailable backends, invalid Certificates, ambiguity, and objective mismatch fail closed before the Goal Tool body executes. The policy does not select a Study, terminal outcome, Candidate, or Certificate and does not modify the generic Goal service or agent loop.

## Product and replay behavior

Observation schema version 11 carries an optional public union of promotion and exhaustion Completion Certificates. The model Consumer instructs the Agent to re-observe after a terminal mutation and to call `get_goal` followed by `update_goal complete` only when the matching Certificate is present. The replay-only Web renderer shows public Certificate identity and hashes; exhaustion rows additionally show reason codes and insufficient budget names while omitting private requirement amounts.

The development headless and Web compositions mount the Goal Tool, completion policy, Goal Round Driver, and Prompt Optimization autonomy policy. Their deterministic promotion path reaches revision 22, observes the Certificate, reads the exact Goal revision, and completes the Goal. Budget-exhausted paths use the same completion authorization after an atomic `mark_exhausted` directive. Non-terminal failures keep the Goal active and continue through later Agent-selected rounds.

## Verification

Python tests cover canonical ordering, deterministic identity, private-field redaction, atomic promotion and exhaustion issuance, objective mismatch, ambiguous or missing proof, cross-terminal rows, stored-payload tampering, authoritative hash recomputation, and transaction rollback. TypeScript tests cover the Certificate union, strict wire parsing, Observation and directive invariants, exact live Goal binding, Provider restart authorization, and Policy delegation or denial behavior.

The keyless Loader and snapshot scenario exercises promotion, Certificate observation, `get_goal`, Policy-authorized `update_goal complete`, one durable terminal Certificate, and a completed Goal without adding a Study revision. Focused exhaustion tests exercise the second terminal Certificate and completion authorization. The Web composition renders both public Certificate forms, reconstructs them after reload, and checks that protected content and private exhaustion requirement rows remain absent. The credentialed real-model scenario requires any completed Goal to be backed by one revalidated terminal Certificate.

## Alternatives considered

**Trust the assistant's final response or a terminal Study row directly.** Rejected because neither binds the current Goal objective nor proves that all terminal evidence and audit hashes remain intact.

**Let the model submit Certificate fields or choose the Study to authorize.** Rejected because model-selected proof would weaken the Session, Goal, and objective binding. Authorization derives all ownership and selection inputs from the live Agent and persisted Kernel state.

**Emit a separate Certificate tool or Session event.** Rejected because the terminal Observation already projects the Certificate and SQLite remains authoritative. Another mutation or event would duplicate state and could imply an extra Study revision.

**Complete the Goal inside the Kernel terminal transaction.** Rejected because the Kernel does not own the generic Harness Goal lifecycle and no cross-store atomic transaction exists. The independent pre-execute policy revalidates persisted proof immediately before the Goal Service transition.

**Certify an Agent-reported exhaustion choice without deterministic budget proof.** Rejected because the model does not own hard-budget truth. Only the Kernel-proven terminal path described by the autonomous exhaustion decision can issue that Certificate.

## Consequences

A governed promotion or proven hard-budget exhaustion can end the bound Harness Goal without trusting model prose, while incomplete Studies, stale objectives, foreign Sessions, ambiguous outcomes, and tampered storage remain unable to do so. Study termination and Goal completion use separate durable transitions: the Kernel atomically issues one terminal Certificate, then the Policy revalidates it before the Session-backed Goal changes to `complete`.

The development composition supports both terminal outcomes and autonomous multi-round continuation. A shipped product Prompt Optimizer Preset or Bundle remains a separate packaging, support, and default-policy decision.
