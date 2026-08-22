# Prompt Optimization packages

[English](README.md) | 中文

该 package family 在不修改核心 agent loop 的前提下，增加用于盲化 Study 观测与原子 Hypothesis Ledger 写入的 Harness 原生 Prompt Optimization capability seam：

- [`dsh-prompt-optimization`](prompt-optimization/README.md) 定义 `ctx.promptOptimization`、观测类型以及带 revision fence 的假设修改类型。
- [`dsh-prompt-optimization-local`](prompt-optimization-local/README.md) 通过 `ctx.subprocess` 将该 seam 绑定到本仓库自有的 Python/SQLite 内核。
- [`dsh-tool-prompt-optimization`](tool-prompt-optimization/README.md) 向模型暴露 `prompt_optimization_observe` 与 `prompt_optimization_hypothesis`。

确定性内核位于 [`python/prompt-optimization`](../../python/prompt-optimization/README.md)，无密钥开发组合位于 [`examples/prompt-optimizer`](../../examples/prompt-optimizer/README.md)。Controller Lease 与 Harness Session/Goal 绑定尚未实现，因此目前没有产品 preset 授予写权限。
