# @deepseek-ai/dsh-prompt-optimization-policy

English | [中文](README.zh.md)

This stateless policy blocks model-driven `update_goal complete` calls until the Prompt Optimization Provider revalidates one unique promotion or Kernel-proven hard-budget exhaustion Completion Certificate for the exact live Session, Goal, and Goal objective. It delegates unrelated tools and non-completion Goal operations through `next()`. If the caller signal is already aborted, it also delegates so the Tool Runtime retains its standard `ABORTED_BEFORE_DISPATCH` result; a Provider-originated cancellation without a caller abort remains a fail-closed authorization error.

The deterministic Kernel owns Certificates and terminal outcome selection. The policy cannot select a Study, Candidate, directive, outcome, or Certificate and does not modify the generic Goal service or agent loop.

## Model Experience

### Goal completion policy

#### What the model sees

A missing, invalid, ambiguous, cross-terminal, or stale-objective Certificate returns a stable denial before the Goal Tool body runs. A valid promotion or exhaustion Certificate allows the ordinary Goal Tool and every later policy in the waterfall to continue.

#### Token effect

No additional Tool schema or result is registered. Denials add one bounded policy message to the existing `update_goal` result.

#### KV Cache effect

None while the mounted policy set is unchanged. Authorization happens during Tool execution after the model request.

## Known Limitations and Deferred Work

- The policy authorizes only deterministic Kernel Certificates; an Agent statement, directive without proof, promotion row, or terminal Study state is insufficient.
- Product-level Prompt Optimizer preset and Bundle packaging remain separate from completion authorization.
