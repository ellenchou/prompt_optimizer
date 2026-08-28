# dsh-prompt-optimization-evaluator

English | [中文](README.zh.md)

`@deepseek-ai/dsh-prompt-optimization-evaluator` defines `ctx.promptOptimizationEvaluators`, the Host-plane registry that selects and executes Prompt Optimization evaluator backends without coupling the deterministic Kernel provider to one model transport.

Backends declare a stable id, `advisory` or `authoritative` evidence grade, `online` or `batch` execution mode, cancellation and recovery support, and a cheap local availability check. Preparation freezes a bounded non-secret execution identity. Recovery executes the exact frozen backend id rather than re-running deployment selection.

Selection is registration-order independent. A configured backend must exist, match the requested evidence grade, and be available. Without configuration, exactly one available backend of the requested grade must exist. Duplicate, missing, unavailable, ambiguous, mismatched, and invalid-result states fail with stable Prompt Optimization error codes.

## Model Experience

None, as the registry adds no tools, prompt text, or model request content; evaluator Providers and Consumers own those effects.

#### KV Cache effect

None.

## Known Limitations and Deferred Work

- **The registry does not fail over between backends** — explicit or unambiguous resolution fails when the selected backend is unavailable; deployment must restore that backend or change routing for a new Run, while recovery remains pinned to the original backend.
