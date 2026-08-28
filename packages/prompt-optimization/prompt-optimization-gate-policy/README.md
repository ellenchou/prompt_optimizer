# @deepseek-ai/dsh-prompt-optimization-gate-policy

English | [中文](README.zh.md)

This stateless policy requires one-shot human approval for `prompt_optimization_request_gate`. It listens on `tools/pre-execute`, returns `ask` only for the protected Gate tool, and delegates every unrelated call through `next()`. The Tool Runtime resolves the request through the installed approval service before the tool body runs, so rejection, cancellation, or an unavailable approval channel prevents the Kernel from reserving `gate_requests`, `protected_runs`, or `model_calls`.

The policy does not inspect or rewrite Gate arguments and does not implement evaluation or promotion. Those responsibilities remain in the Prompt Optimization tool, provider, and deterministic Kernel.

## Model Experience

### Gate approval denial

#### What the model sees

When approval is rejected or unavailable, the Tool Runtime returns its normal approval-denial tool result with `isError: true`. An allowed request produces the Gate tool's normal output; this package adds no prompt section or tool schema.

#### Token effect

Zero tokens before a Gate call. A denial is retained as the ordinary tool result for that call.

#### KV Cache effect

Append-only when a Gate call is denied; the result follows the reusable request prefix.

## Known Limitations and Deferred Work

- **One-shot approval only** — the package intentionally does not persist a reusable Gate grant; every protected Gate request asks independently.
