# Prompt Optimization packages

English | [中文](README.zh.md)

This family adds a Harness-native Prompt Optimization capability seam for blind study observation and atomic Hypothesis Ledger writes without changing the core agent loop:

- [`dsh-prompt-optimization`](prompt-optimization/README.md) defines `ctx.promptOptimization`, the observation types, and the revision-fenced hypothesis mutation types.
- [`dsh-prompt-optimization-local`](prompt-optimization-local/README.md) binds the seam to the repository-owned Python/SQLite kernel through `ctx.subprocess`.
- [`dsh-tool-prompt-optimization`](tool-prompt-optimization/README.md) exposes `prompt_optimization_observe` and `prompt_optimization_hypothesis` to a model.

The deterministic kernel lives under [`python/prompt-optimization`](../../python/prompt-optimization/README.md), and the keyless development composition lives under [`examples/prompt-optimizer`](../../examples/prompt-optimizer/README.md). No product preset grants write authority yet because Controller Lease and Harness Session/Goal binding are not implemented.
