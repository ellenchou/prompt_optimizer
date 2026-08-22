# @deepseek-ai/dsh-tool-prompt-optimization

English | [中文](README.zh.md)

Hypothesis-capable Consumer for [`ctx.promptOptimization`](../prompt-optimization/README.md). It registers one system-prompt policy and two tools: `prompt_optimization_observe(study_id, expected_revision?)` and `prompt_optimization_hypothesis(study_id, expected_revision, idempotency_key, operation, hypothesis_id, evidence_refs, rationale, ...)`.

Both tools validate the closed Study identity format. The write tool also requires a caller-owned hypothesis identity, a positive safe revision, a retry-safe idempotency key, at least one opaque evidence reference, and a rationale. `propose` and `revise` require statement, rejection-condition, and target-cluster fields; `retire` rejects those replacement fields. The Service owns the atomic commit after tool-side structural validation.

## Model Experience

### Hypothesis guidance

#### What the model sees

Every request in the plugin scope says to observe before a write, use the observed revision and current action authority, submit one mutation, and re-observe after success. The guidance states that the kernel checks bounded fields and references but does not semantically prove falsifiability, run experiments, spend budgets, or promote prompts.

#### Token effect

Small fixed input cost per request while the plugin is active.

#### KV Cache effect

Prefix-stable while the plugin scope and guidance text are unchanged. Activation or disposal may invalidate reuse from this prompt section.

### Tool schemas

#### What the model sees

The generated [`prompt_optimization_observe` and `prompt_optimization_hypothesis` schemas](../../../docs/tool-catalog.md#deepseek-aidsh-tool-prompt-optimization). The observation contains aggregate facts and `execute` or `suggest_only` authority; the action result contains the action identity, affected hypothesis, status, operation, and exact revision transition. No tool accepts an executable, path, arbitrary action, experiment, candidate, budget, or promotion input.

#### Token effect

Fixed schema cost on every request where the tools are visible.

#### KV Cache effect

Prefix-stable while tool definitions and visibility are unchanged. Registration lifecycle or scoped restrictions may invalidate reuse from the changed schema tokens.

### Observation and action results

#### What the model sees

Pretty-printed JSON containing blind aggregate Study facts or one committed action. Observation protection flags remain false, and only `propose_hypothesis` may currently carry `execute` authority; experiment and stop directions remain `suggest_only`.

#### Token effect

Variable result cost proportional to aggregate clusters, hypotheses, counters, references, and action history returned in the current call. Results remain in Session history until another configured subsystem compacts them.

#### KV Cache effect

Append-only; new results follow the reusable request prefix and do not invalidate existing KV-cache entries.

## Known Limitations and Deferred Work

- **No experiment execution exists** — hypothesis commits do not start candidates, jobs, or budget reservations.
- **No writable product preset exists** — the tool remains in the development example until controller ownership is implemented.
- **Aggregate arrays are not paginated** — trusted Study construction must keep version-1 observations within the provider output cap.
- **Deterministic checks do not ensure research quality** — they protect authority, references, and data exposure rather than judging the hypothesis.
