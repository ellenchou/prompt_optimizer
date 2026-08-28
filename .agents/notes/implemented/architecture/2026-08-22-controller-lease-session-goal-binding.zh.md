# Agent Note: Controller Lease 的 Session 与 Goal 绑定

Status: implemented

[English](2026-08-22-controller-lease-session-goal-binding.md) | 中文

## 问题

Study revision fence 可以拒绝过期写入，但不能确定哪个 Harness 执行拥有写权限。两个 Session 可能观察到相同 revision；fork 可以继承 transcript 上下文，却不应自动继承操作权限；运行时重启后还必须区分合法的 Session 恢复与其他调用方。把所有权 token 暴露给模型会让授权进入不可信的 prompt 和工具参数。

## 决策

Python/SQLite Kernel 为每个 Study 管理一个持久 active Controller Lease。Schema 版本 4 引入 Lease generation 以及 canonical acquire、transfer 和 release action 记录；schema version 16 在 Hypothesis、Candidate、Screen、Selection、protected Gate、reservation、decision 与 promotion ledger 旁继续保留这些记录。每次修改都在 `BEGIN IMMEDIATE` 下运行，检查幂等键和精确 Study revision，执行 Study 与 Goal 前置条件校验，修改 Lease、写入 action 结果，并原子递增 Study revision。每次 acquire 或 transfer 都会增加 generation，且 generation 永不回退；release 只关闭当前 generation，不创建新 generation。

Lease 绑定 opaque Harness Session 与 Goal identity。TypeScript Service 要求观测、Controller 修改、假设修改、每项 CandidatePool 与 Evaluation action、continuation directive、protected Gate request 和 Evaluation recovery 都携带 exact live `Agent`。Local Provider 验证该 Agent 是注册表中的当前对象，并通过 `ctx.goals` 解析当前 Goal；工具和命令请求不能提供 Session ID、Goal ID、Lease ID 或 generation。若子进程返回的 Controller 结果 identity 与调用方不一致，Provider 会以 `BACKEND_PROTOCOL_ERROR` 拒绝。

Observation 是调用方相对视图：没有 active Lease 时返回 `unbound`，exact Session 与 Goal 匹配时返回 `owned`，其他情况返回 `held_by_other`。已绑定观测只附带正 generation，不向模型暴露拥有者 Session、Goal 或 Lease identity。

假设修改、CandidatePool 与 Evaluation action、continuation directive、protected Gate request 和 Evaluation recovery 都要求 active Goal，并且调用 Session 与 Goal 拥有 active Lease；每个动作还会校验其允许的 Study lifecycle 状态。对应 action 会记录授权 Lease、generation、Session 与 Goal，以供确定性审计。因此 Session fork 即使共享此前上下文，也默认只读。显式人工 transfer 会创建新 generation，并向 fork 授予控制权。使用相同持久化 Session 与 Goal identity 重建运行时会保留所有权，无需签发新 Lease。

`@deepseek-ai/dsh-command-prompt-optimization` 向人工命令适配器暴露 `/prompt-optimizer status`、`attach`、`transfer` 和 `release`。只有 exact live top-level Agent 可以执行这些命令。每次修改都会先观察最新 revision，再以命令执行 identity 作为幂等来源执行一次 CAS；发生并发修改时直接失败，不会隐式重试。模型工具不暴露任何 Controller 修改。

Kernel 成功提交后，Local Provider 会先向所属 Session 追加 `prompt-optimization/controller-change`，再发出 `prompt-optimization/controller-lease-committed`。Capability invariant 要求同一 action identity 只有一条 Session Event，且 payload 完全匹配。SQLite 仍然是 Study 所有权权威；Session Event 让 Harness 可见的控制权修改能够持久化和投影，但它是独立的持久化步骤。

该决策在不修改 `agent-loop` 的前提下扩展了 [Hypothesis Ledger 纵向闭环](2026-08-20-hypothesis-ledger-vertical-slice.md)。[Candidate 与 Artifact 基础](2026-08-23-candidate-artifact-foundation.md)为 Candidate 物化和一次硬预算提交复用相同的所有权检查。[Screen 与恢复](2026-08-24-atomic-screen-evaluation-durable-job-recovery.md)、[Selection checkpoint](2026-08-24-atomic-selection-evaluation.md)和 [Candidate 漏斗与 continuation](2026-08-25-evidence-grade-candidate-funnel-and-continuation.md)决策会为每项基于 Job 的评估、ranking 与研究方向复用该 Lease。[Protected Evaluation 与受治理晋级决策](2026-08-25-protected-evaluation-governed-promotion.md)为经批准的 Gate 请求与 protected recovery 复用该 Lease。更广泛的 [Harness 原生自主 Prompt Optimizer 提案](../../proposed/architecture/2026-08-20-harness-native-autonomous-prompt-optimizer.md)会使用 [Completion Certificate 与 Goal policy](2026-08-26-promotion-completion-certificate-and-goal-policy.md)和[自主多轮 exhaustion 决策](2026-08-27-autonomous-multi-round-exhaustion-certificate.md)完成两类终态；产品 preset 仍是独立工作。[Prompt Optimization Web 展示](../feature/2026-08-22-prompt-optimization-web-presentation.md)会渲染持久化的命令、观测、漏斗、directive、Gate 与 promotion evidence，但不会成为管理权威。

## 验证

Kernel 测试覆盖单 active Lease、generation 单调递增、幂等重放与冲突、revision fence、所有权检查、transfer 与 release 规则、fork 行为，以及由 Lease 授权的假设与 Candidate 审计。Service 与 Provider 测试覆盖 live Agent 与 Goal 查询、wire 校验、后端 identity 不匹配、Session Event 顺序、fork transfer 和同 Session 恢复。人工命令包含单元、invariant 和真实 Loader 组合测试。无密钥示例与 snapshot 覆盖 Goal 创建、revision 4 的人工 attach、模型假设提交、有界双 Candidate Episode、两个 opt_train Screen、确定性 Top-K、两个 K=3 opt_val Evaluation、Pareto selection、K=3 独立 dev，以及到 revision 22 的经批准 protected Gate。它们验证 Session evidence、外部 SQLite 状态、私有调用持久化、预算结算、finalist 与 Gate decision、promotion 和 Artifact 完整性。

## 考虑过的替代方案

**只使用 Study revision fence，不绑定 Session 或 Goal 所有权。** 不采用，因为新鲜度无法区分授权 Controller 与另一个观察到相同状态的调用方。

**把 Lease token 暴露给模型。** 不采用，因为 prompt 内容、工具参数和 transcript 重放都不是可信授权通道，复制 token 还会使 fork 隔离失效。

**让 Session fork 自动继承控制权。** 不采用，因为 fork 是新的执行 identity，可能进入不同研究分支。人工 transfer 让权限变化保持显式且可审计。

**使用 Session Event 作为 Study 所有权权威。** 不采用，因为 Prompt Optimization 事实必须独立于 Harness event 投影存活，并与 Study revision 修改原子提交。Session Event 只在 Kernel 提交后记录 Harness 可见结果。

**修改 `agent-loop` 强制执行所有权。** 不采用，因为 Agent、Goal、command、Session Event、Service 与 invariant 扩展点已经能以更小影响范围完成组合。

**增加自动 Lease 超时或故障转移。** 暂缓，因为 expiration 会在持久 Job 恢复存在前引入时钟、存活性和 split-brain 策略。当前机制要求显式人工 transfer 或 release。

## 影响

模型选择的假设、CandidatePool、Evaluation、continuation、Gate request 与 recovery 写入具有与现有 Harness identity 绑定的确定性单写者，且不会向模型暴露凭证或所有权修改。Fork 会失败关闭，同 Session 恢复仍可使用，每次所有权转换都会推进 Study revision，人工干预具有可移植的命令路径和 Session 证据。

Lease 本身不会使 Prompt Optimizer 实现自主闭环。人工 transfer 会立即执行，没有独立确认流程；如果进程在两次提交之间失败，SQLite 与 Session Event 持久化可能分歧；遗留所有者需要人工显式恢复。Web 展示会观察相同的调用方相对状态与 Session Event，同时保留仅人工可修改的规则和 Kernel 的 SQLite 权威；它不提供管理面板或直接修改路径。
