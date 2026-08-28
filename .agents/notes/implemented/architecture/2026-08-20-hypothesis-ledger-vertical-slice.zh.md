# Agent Note: Hypothesis Ledger 纵向闭环

Status: implemented

[English](2026-08-20-hypothesis-ledger-vertical-slice.md) | 中文

## 问题

Hypothesis Ledger 向模型提供有界研究权限，同时避免把假设修改与 Candidate 物化、评估、晋级或 protected 数据权限混合在一起。它必须在真实 Loader、agent loop、工具、子进程、Python、SQLite、Session Event 和持久化路径上保留盲化观测保证。通用子进程或 workflow 启动会让模型选择执行细节，并把战略转换隐藏在一次调用内。

## 决策

面向模型的 capability 保持为包含三个 package 的 seam。`@deepseek-ai/dsh-prompt-optimization` 负责 `ctx.promptOptimization`、盲化观测类型、判别式写请求、带品牌 identity、稳定错误和观测／动作 invariant。`@deepseek-ai/dsh-prompt-optimization-local` 负责子进程生命周期与严格 wire 解析。`@deepseek-ai/dsh-tool-prompt-optimization` 负责六个模型工具及其固定指引。本仓库自有的 Python package 是 Study、Hypothesis Ledger、Candidate、Evaluation、Artifact、Gate、promotion 和预算事实的唯一权威。人工所有权是独立 Consumer，由 [Controller Lease 决策](2026-08-22-controller-lease-session-goal-binding.md)记录；Candidate 持久化归 [Candidate 与 Artifact 基础](2026-08-23-candidate-artifact-foundation.md)所有；protected promotion 归 [Protected Evaluation 与受治理晋级决策](2026-08-25-protected-evaluation-governed-promotion.md)所有。

SQLite schema 版本 16 保存带目标 cluster 数组、evidence reference 数组和 rationale 的假设，并为每项假设修改保存 canonical 请求、canonical 结果、请求 hash、operation、hypothesis identity、授权 Controller Lease、Harness Session 与 Goal identity，以及被消费和提交的 revision。Candidate、Artifact、Screen、Selection、protected Evaluation、私有 evaluator call、reservation、Gate decision 与 promotion 表使用同一个 pre-release schema 版本。打开旧数据库会失败，可信部署必须 bootstrap 新数据库。

`commitHypothesis(agent, request)` 接受封闭的 `propose`/`revise`/`retire` 联合类型，并从 exact live Agent 派生可信 Session 与 Goal identity。每个请求都要求正 `expectedRevision`、可重试的 `idempotencyKey`、调用方拥有的 `HypothesisId`、至少一个 Study 内 evidence reference，以及有界 rationale。Propose 与 revise 还要求有界 statement、有界且非平凡的拒绝条件，以及至少一个 Study 内失败 cluster；retire 会拒绝这些替换字段并产生显式 `retired` 状态。这些检查建立结构与作用域保证，但不声称在语义上证明自然语言陈述具有科学可证伪性。

一个 `BEGIN IMMEDIATE` 事务完成同 key 重放检查、revision fence、Study 生命周期与动作权限检查、active Controller Lease 与 active Goal 验证、请求校验、账本修改、canonical 审计持久化和单步 Study revision 递增。完全相同的重试即使在 revision 已前移后也会返回存储结果；同 key 下的不同请求以 `IDEMPOTENCY_CONFLICT` 失败。成功结果携带稳定的 `HypothesisActionId`、受影响假设、结果状态、授权 Lease identity 与 generation，以及精确的前后 revision。

`allowed_actions` 根据权威 Study、Goal、Controller、Hypothesis、Episode、Candidate、Evaluation、manifest、ranking、finalist、directive、promotion 与预算事实派生。只有调用 Session 与 active Goal 拥有当前 Lease 时，`ready` 或 `exploring` Study 才会授予可执行写权限。实验权限会区分 Episode 创建、Candidate 物化、opt_train Screen、确定性 Top-K、opt_val Selection、Pareto finalist 选择与独立 dev evaluation，并要求各动作满足精确 lifecycle 与预算前置条件。`request_gate/execute` 要求唯一 dev-eligible `gate_ready` finalist，并且 `gate_requests`、`protected_runs` 与 `model_calls` 都有余额；completed Study 不暴露写动作。未绑定或其他调用方只得到 `suggest_only`，active Evaluation 会让 Study 进入 `job_running`，停止方向始终为 `suggest_only`。Service invariant 会拒绝缺少所有权或对应持久化前置条件的可执行写权限。

盲化 Observation schema version 11 投影聚合事实、调用方相对的 Controller 状态、假设摘要、CandidatePool Episode 与 ranking、Candidate identity 与 lineage、Screen、Selection、dev 和 protected Evaluation 摘要、opt_val causal entry、finalist decision、continuation directive、可选 promotion identity、used 与 reserved 预算计数、动态动作权限和普通 opaque Artifact reference。它排除 Candidate Prompt 内容、可信评估输入与期望输出、evaluator prompt、逐调用输出、protected 指标与 evidence、Harness identity、Lease identity、进程诊断和路径。Store 只读取私有 evaluator 输出与 protected 行来验证公开值未包含其字面内容；两类数据都不会进入投影。

Consumer 暴露 `prompt_optimization_observe`，以及非并发安全的 `prompt_optimization_hypothesis`、`prompt_optimization_experiment`、`prompt_optimization_directive`、`prompt_optimization_request_gate` 和 `prompt_optimization_recover`。假设工具要求显式 hypothesis identity、revision、幂等、evidence 和 rationale 字段，执行 operation 专属结构检查，并返回完整动作 revision 转换。所有写工具都不能提交 Controller identity 或所有权修改；Gate 工具还不能提交 protected 数据、evaluator、阈值或 promotion override。每次成功读取与写入都会发出对应 typed event，普通 `tool/call` 和 `tool/result` Session Event 则保留模型可见证据。

写权限仍限于开发用途。`examples/prompt-optimizer/` 创建 active Goal，使用人工 `/prompt-optimizer attach` 命令，再让 scripted model 或真实模型执行 evidence-grade Candidate 漏斗、经批准的 protected Gate、promotion 或基于 evidence 的 continuation，并重新观测。后续协议分别由 [Screen 与恢复](2026-08-24-atomic-screen-evaluation-durable-job-recovery.md)、[Selection checkpoint](2026-08-24-atomic-selection-evaluation.md)、[Candidate 漏斗与 continuation](2026-08-25-evidence-grade-candidate-funnel-and-continuation.md)和 [protected promotion](2026-08-25-protected-evaluation-governed-promotion.md)决策负责。[Completion Certificate 与 Goal policy](2026-08-26-promotion-completion-certificate-and-goal-policy.md)治理 Goal 完成，[自主多轮续行与 exhaustion certification](2026-08-27-autonomous-multi-round-exhaustion-certificate.md)负责调度后续研究 Round 并证明预算终态。仓库仍不发布可写产品 Prompt Optimizer preset 或 Bundle。

独立性检查会扫描 package、Python 和示例根目录中的源码软链接与原 Prompt 优化仓库引用。运行时 executable、数据库路径、seed 和工作目录仍属于可信部署配置，而不是模型参数。

## 测试

Python 标准库测试覆盖 schema 版本拒绝、版本 14 列、严格 RPC 字段、提交与重放、冲突幂等 payload、过期 revision、Controller 所有权、调用方 identity、revise／retire 状态转换、动态动作权限、未知 cluster、非法 artifact、必需 evidence、拒绝条件结构检查、失败时不残留动作行、protected canary 变体，以及 POSIX／Windows／UNC／file 路径拒绝。

TypeScript 测试覆盖观测与动作 invariant、精确 revision 转换、依赖所有权的可执行权限、严格动作解析、稳定错误映射、真实子进程提交与重放、fork 与 resume 行为、operation 专属工具校验、HMR dispose 和全部六个模型工具。无密钥 e2e 与 snapshot 通过真实 Loader 组合运行人工 attach → observe → 假设提交 → 有界 CandidatePool → opt_train Screen → Top-K → K 次 opt_val → Pareto → 独立 dev → 经批准的 protected Gate → promotion，检查持久化 Session Event，并在进程退出后验证 SQLite、私有 evaluator call、预算、Gate decision、promotion 与 Artifact Store 事实。真实模型 e2e 在有 key 时使用相同的外部持久化断言。

## 考虑过的替代方案

**暴露旧 Python workflow 或通用子进程命令。** 不采用，因为 executable、路径和路由选择会跨越模型边界，仓库也会依赖未声明的外部状态。

**在 TypeScript 中另行实现 Study 状态。** 不采用，因为两套持久化权威会在实验协议出现前发生分歧；TypeScript 只校验传输并投影 Python 拥有的事实。

**由 Kernel 分配 hypothesis identity。** 不采用，因为调用方拥有的 identity 使重试保持确定性，也让 Kernel 能够拒绝重复或外部条目，而不引入隐藏命名行为。

**把文本启发式当作语义可证伪性校验。** 不采用，因为有界文本检查无法建立科学含义。API 将该字段称为拒绝条件，并且只承诺结构校验。

**只用 revision fence 作为写权限。** 不采用，因为 revision 只能证明新鲜度，不能确定哪个 Harness Session 和 Goal 可以控制 Study。Controller Lease 决策单独提供该所有权。

**把假设修改与 Candidate 物化或评估合并。** 不采用，因为这些操作具有不同的 identity、校验、持久化、预算和恢复语义。每次原子修改后把控制权交还模型，可以让战略转换保持可见且可审计。

## 影响

Prompt Optimizer 可以持久记录一次由模型选择的研究修改，而确定性代码保留 revision、生命周期、所有权、引用、数据暴露和审计权限。重放保持完全一致，冲突重试失败关闭，retire 与无定论 evidence 可以区分，每次成功动作都会通过新观测把控制权交还模型。

Hypothesis Ledger 本身不授予产品可用性或评估进度。Candidate 物化、模型驱动 Screen Job、CandidatePool ranking、Selection 比较、独立 dev eligibility、protected Gate evaluation、多资源 reservation、promotion、continuation directive 与显式 recovery 都属于独立能力。Promotion 与确定性硬预算 exhaustion certification、Goal 完成授权和自动多轮调度属于独立能力。开发组合已经把这些能力组合起来，但未来可写产品 preset 仍需明确作出产品包装与支持决策，不能原样复用测试基础设施。