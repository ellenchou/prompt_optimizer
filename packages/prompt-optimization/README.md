# Prompt Optimization packages

English | [中文](README.zh.md)

This family adds a Harness-native Prompt Optimization capability seam for blind Study observation, human-controlled ownership, atomic Hypothesis and Candidate writes, and asynchronous Screen plus Selection Evaluation without changing the core agent loop:

- [`dsh-prompt-optimization`](prompt-optimization/README.md) defines `ctx.promptOptimization`, branded Candidate, Artifact, and Evaluation identities, Controller Lease and research actions, Session Events, and invariants.
- [`dsh-prompt-optimization-local`](prompt-optimization-local/README.md) binds the seam to the repository-owned Python/SQLite Kernel, private Artifact Store, and Harness Job registry through `ctx.subprocess`, deriving authority from the exact live Agent and current Goal.
- [`dsh-command-prompt-optimization`](command-prompt-optimization/README.md) exposes human-only Controller Lease status, attach, transfer, and release commands.
- [`dsh-tool-prompt-optimization`](tool-prompt-optimization/README.md) exposes blind observation, Lease-gated hypothesis and Candidate actions, static Screen and paired Selection launch, and explicit lost-Job recovery to a model.

The deterministic Kernel lives under [`python/prompt-optimization`](../../python/prompt-optimization/README.md), and the keyless development composition lives under [`examples/prompt-optimizer`](../../examples/prompt-optimizer/README.md). The family remains development-only because protected evaluation, Gate and promotion decisions, completion certificates, and the autonomous multi-round product preset are not implemented.
