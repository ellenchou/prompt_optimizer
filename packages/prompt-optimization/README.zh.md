# Prompt Optimization packages

[English](README.md) | 中文

该 package family 在不修改核心 agent loop 的前提下，增加用于盲化 Study 观测、人工控制所有权、原子 Hypothesis 与 Candidate 写入，以及异步 Screen 与 Selection Evaluation 的 Harness 原生 Prompt Optimization capability seam：

- [`dsh-prompt-optimization`](prompt-optimization/README.md) 定义 `ctx.promptOptimization`、带品牌的 Candidate、Artifact 与 Evaluation identity、Controller Lease 与研究动作、Session Event 和 invariant。
- [`dsh-prompt-optimization-local`](prompt-optimization-local/README.md) 通过 `ctx.subprocess` 将该 seam 绑定到本仓库自有的 Python/SQLite Kernel、私有 Artifact Store 与 Harness Job registry，并从 exact live Agent 和当前 Goal 派生权限。
- [`dsh-command-prompt-optimization`](command-prompt-optimization/README.md) 提供仅限人类使用的 Controller Lease 状态、绑定、转移和释放命令。
- [`dsh-tool-prompt-optimization`](tool-prompt-optimization/README.md) 向模型暴露盲化观测、受 Lease 约束的假设与 Candidate 动作、静态 Screen 与配对 Selection 启动，以及显式的 Job 丢失恢复。

确定性 Kernel 位于 [`python/prompt-optimization`](../../python/prompt-optimization/README.md)，无密钥开发组合位于 [`examples/prompt-optimizer`](../../examples/prompt-optimizer/README.md)。由于 protected evaluation、Gate 与晋级裁决、完成证书以及自主多轮产品 Preset 尚未实现，该 family 仍只用于开发验证。
