# Agent Note: Controller Lease Session and Goal binding

Status: implemented

English | [中文](2026-08-22-controller-lease-session-goal-binding.zh.md)

## Problem

A Study revision fence prevents stale writes but does not identify which Harness execution owns the right to write. Two Sessions can observe the same revision, a fork can inherit transcript context without inheriting operational authority, and a restarted runtime must distinguish legitimate Session recovery from a different caller. Exposing an ownership token to the model would move authorization into untrusted prompt and tool arguments.

## Decision

The Python/SQLite Kernel owns one durable active Controller Lease per Study. Schema version 4 introduced Lease generations and canonical acquire, transfer, and release action records; schema version 16 retains them alongside the Hypothesis, Candidate, Screen, Selection, protected Gate, reservation, decision, and promotion ledgers. Each mutation runs under `BEGIN IMMEDIATE`, checks an idempotency key and exact Study revision, enforces the Study and Goal preconditions, changes the Lease, writes the action result, and increments the Study revision atomically. Generations increase on every acquire or transfer and never decrease; release closes the current generation without creating another.

A Lease binds opaque Harness Session and Goal identities. The TypeScript Service requires an exact live `Agent` for observation, Controller mutation, hypothesis mutation, every CandidatePool and Evaluation action, continuation directives, protected Gate requests, and Evaluation recovery. The Local Provider verifies that the Agent is the current registry object and resolves its current Goal through `ctx.goals`; tool and command requests cannot provide Session ID, Goal ID, Lease ID, or generation. A mismatched Controller result from the subprocess fails as `BACKEND_PROTOCOL_ERROR`.

Observation is caller-relative. It reports `unbound` when no active Lease exists, `owned` when the exact Session and Goal match, and `held_by_other` otherwise. A bound observation includes only the positive generation. It does not expose the owning Session, Goal, or Lease identity to the model.

Hypothesis mutation, CandidatePool and Evaluation actions, continuation directives, protected Gate requests, and Evaluation recovery require an active Goal and an active Lease owned by the calling Session and Goal; each action also enforces its permitted Study lifecycle state. Their action records preserve the authorizing Lease, generation, Session, and Goal for deterministic audit. A Session fork therefore starts read-only even when it shares earlier context. An explicit human transfer creates a new generation and grants the fork control. Rebuilding a runtime with the same durable Session and Goal identities preserves ownership without issuing a new Lease.

`@deepseek-ai/dsh-command-prompt-optimization` exposes `/prompt-optimizer status`, `attach`, `transfer`, and `release` to human command adapters. Only an exact live top-level Agent may execute the command. Each mutation first observes the latest revision and performs one CAS attempt using the command execution identity as its idempotency source; concurrent changes fail instead of being retried implicitly. No Controller mutation is exposed as a model tool.

After a successful Kernel mutation, the Local Provider appends `prompt-optimization/controller-change` to the owning Session and then emits `prompt-optimization/controller-lease-committed`. The capability invariant requires exactly one Session Event with the same action identity and payload. SQLite remains the authority for Study ownership; the Session Event makes the Harness-visible control change durable and projectable but is a separate durability step.

This decision extends the [Hypothesis Ledger vertical slice](2026-08-20-hypothesis-ledger-vertical-slice.md) without changing `agent-loop`. The [Candidate and Artifact foundation](2026-08-23-candidate-artifact-foundation.md) reuses the same ownership checks for Candidate materialization and one hard-budget commit. The [Screen and recovery](2026-08-24-atomic-screen-evaluation-durable-job-recovery.md), [Selection checkpointing](2026-08-24-atomic-selection-evaluation.md), and [Candidate funnel and continuation](2026-08-25-evidence-grade-candidate-funnel-and-continuation.md) decisions reuse the Lease for every Job-backed evaluation, ranking, and research direction. The [Protected Evaluation and governed promotion decision](2026-08-25-protected-evaluation-governed-promotion.md) reuses it for approved Gate requests and protected recovery. The broader [Harness-native autonomous Prompt Optimizer proposal](../../proposed/architecture/2026-08-20-harness-native-autonomous-prompt-optimizer.md) uses the [Completion Certificate and Goal policy](2026-08-26-promotion-completion-certificate-and-goal-policy.md) and [autonomous multi-round exhaustion decision](2026-08-27-autonomous-multi-round-exhaustion-certificate.md) for both terminal paths; a product preset remains separate work. The [Prompt Optimization Web presentation](../feature/2026-08-22-prompt-optimization-web-presentation.md) renders durable command, observation, funnel, directive, Gate, and promotion evidence without becoming a management authority.

## Verification

Kernel tests cover single-active-Lease enforcement, generation monotonicity, idempotent replay and conflict, revision fencing, ownership checks, transfer and release rules, fork behavior, and Lease-backed hypothesis and Candidate audit. Service and Provider tests cover live-Agent and Goal lookup, wire validation, backend identity mismatch, Session Event ordering, fork transfer, and same-Session recovery. The human command has unit, invariant, and real Loader composition coverage. The keyless example and snapshot exercise Goal creation, human attach at revision 4, a model hypothesis commit, a bounded two-Candidate Episode, two opt_train Screens, deterministic Top-K, two K=3 opt_val Evaluations, Pareto selection, K=3 independent dev, and an approved protected Gate through revision 22. They verify Session evidence, external SQLite state, private call persistence, budget settlement, finalist and Gate decisions, promotion, and Artifact integrity.

## Alternatives considered

**Use only the Study revision fence without Session or Goal ownership.** Rejected because freshness does not distinguish an authorized controller from another caller that observed the same state.

**Expose a Lease token to the model.** Rejected because prompt content, tool arguments, and transcript replay are not trusted authorization channels, and token copying would make fork isolation ineffective.

**Let a Session fork inherit control automatically.** Rejected because a fork is a new execution identity and may pursue a different branch. Human transfer makes the authority change explicit and auditable.

**Use Session Events as the authority for Study ownership.** Rejected because Prompt Optimization facts must survive independently of Harness event projection and commit atomically with Study revision changes. Session Events record the Harness-visible consequence after the Kernel commit.

**Modify `agent-loop` to enforce ownership.** Rejected because Agent, Goal, command, Session Event, Service, and invariant extension points already provide the required composition with lower blast radius.

**Add automatic Lease timeout or failover.** Deferred because expiration introduces clock, liveness, and split-brain policy before durable Job recovery exists. The current mechanism requires explicit human transfer or release.

## Consequences

Model-selected hypothesis, CandidatePool, Evaluation, continuation, Gate-request, and recovery writes have a deterministic single-writer owner tied to existing Harness identities without exposing credentials or ownership mutations to the model. Forks fail closed, same-Session recovery remains usable, every ownership transition advances the Study revision, and human intervention has a portable command path plus Session evidence.

The Lease does not make the Prompt Optimizer autonomous by itself. Human transfer is immediate and has no separate confirmation workflow; SQLite and Session Event persistence can diverge if the process fails between their commits; and abandoned owners require explicit human recovery. The Web presentation observes the same caller-relative state and Session Events while preserving the human-only mutation rule and the Kernel's SQLite authority; it provides no management panel or direct mutation path.
