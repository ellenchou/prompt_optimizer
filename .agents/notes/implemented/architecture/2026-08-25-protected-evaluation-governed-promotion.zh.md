# Agent Note: Protected Evaluation 与受治理晋级

Status: implemented

[English](2026-08-25-protected-evaluation-governed-promotion.md) | 中文

## 问题

Selection evidence 可以帮助 Agent 选择 finalist，但不能授权部署，因为同一个研究循环能够根据所有模型可见结果继续调整。最终决策需要独立 protected 数据集、确定性阈值、硬预算记账、持久 Job 恢复，以及模型无法伪造或部分提交的 promotion。人工审批必须发生在任何 protected 工作或 reservation 之前，同时 Web 体验仍需展示足够的聚合状态来解释结果，而不暴露 protected 指标或 evidence。

## 决策

Python Prompt Optimization Kernel 负责 protected manifest 与样本、protected Evaluation Run、evaluator call checkpoint、Gate decision、promotion 及其预算事实。SQLite schema version 16 在既有 Evaluation 与 reservation ledger 旁保存 `protected_manifests`、`protected_samples`、`gate_decisions` 和 `promotions`。私有内容寻址 Artifact Store 保存 canonical protected manifest 与 protected Evaluation evidence。按照仓库的 pre-release schema policy，打开旧数据库会失败。

`ctx.promptOptimization.requestGate(agent, request)` 与 `gate` RPC 接受一个带 revision fence 的请求，目标是由 eligible 独立 dev finalist decision 支撑的唯一 `gate_ready` Candidate。请求只包含 Study 与 Candidate identity、幂等键、Study 内聚合 evidence reference 和非敏感 rationale。Exact live Agent 提供可信 Harness Session、active Goal 与 evaluator route。模型不能提交 protected manifest、样本、期望输出、evaluator override、阈值、decision 或 promotion 指令。

Kernel 会校验 active Controller Lease、Goal phase、Study revision、`gate_ready` lifecycle、唯一 finalist、Candidate identity 与状态、evidence 作用域、不存在其他 active Evaluation 或 promotion、Artifact 完整性、唯一可信 protected manifest，以及 `gate_requests`、`protected_runs` 和 `model_calls` 余额。一个 `BEGIN IMMEDIATE` transaction 会创建持久化 protected Evaluation Run 与首个 attempt，冻结 checkpoint/Candidate Prompt identity、protected manifest identity、evaluator 配置、样本数与重复次数，预留三种资源，将 Study 转为 `job_running`，并在外部工作开始前递增 revision。完全相同的重试会重放已存 action；冲突的幂等键复用会失败关闭。

## 审批与权限

`@deepseek-ai/dsh-prompt-optimization-gate-policy` 监听 `tools/pre-execute`，只对 `prompt_optimization_request_gate` 返回一次性 `ask` decision。Tool Runtime 会在 Tool 主体调用 `requestGate()` 之前解析审批。因此拒绝、取消或审批通道不可用都不会创建 Kernel action，也不会预留 Gate、protected run 或模型调用预算。该 policy 无状态，并通过 `next()` 放行所有无关 Tool call。

审批只授权一次请求，不形成可复用 grant。审批后仍以 Kernel 校验为权威，因此过期 revision、外部 Controller、finalist 变化、预算耗尽、存在其他 active Evaluation 或非法 evidence 仍会失败。人工批准不会暴露或选择 evaluator、protected 数据集、阈值或 promotion 结果。

## Protected 执行与恢复

Local Provider 复用持久化 Evaluation Job lifecycle。它会在派发前绑定进程内 Harness Job，从 Kernel 获取有界私有 work，通过 exact Agent 的 `ctx.llm` route 执行 checkpoint 与 Candidate 配对调用，并把每个已接受输出记录到私有 `evaluation_call_results`。每次调用前都会追加 `prompt-optimization/protected-evaluation-llm-request`，其中只包含 opaque Artifact identity、确定性调用坐标、冻结 evaluator 设置和重建请求所需的 Prompt hash，不包含原始 protected 输入或输出。

Protected Gate 会预留一个 `gate_requests`、一个 `protected_runs` 和 `2 × repeat_count` 个 `model_calls`。经批准的请求一旦进入 Kernel，即使 Job 发布失败也会提交 `gate_requests`。发布前 abandon 会释放 protected run 与全部未消费模型调用；Job 绑定后的失败会提交 protected run、保留已完成模型调用扣减，并只释放未消费调用。显式 recovery 会保留 Evaluation Run、reservation、冻结 evaluator route 和已完成调用，递增 attempt，并且只派发缺失调用。它不能创建另一个 Gate 请求或重复 reservation。

## 裁决与晋级

Kernel 会解析全部持久化 protected 输出，并使用与 Selection 相同的确定性 scorer 计算 target、guard 与 overall 配对指标。部署拥有的 `ProtectedGatePolicy` 按固定顺序应用 overall、target 与 guard 最小增量，以及最大解析失败数。生成的 `pass` 或 `veto`、稳定 reason code、重复次数和私有 evidence hash 构成 canonical Gate decision；Provider 不能提交自有 metrics、evidence、decision 或 promotion flag。

完成的 pass 会在一个 SQLite transaction 中提交剩余预算、Gate decision、唯一 `promotions` 行、Candidate `promoted` 状态、晋级 Prompt Artifact identity 和 Study `completed` revision。完成的 veto 会提交 decision 与预算、把 Candidate 标记为 `vetoed`、不创建 promotion，并让 Study 返回 `exploring`。公开 decision hash 绑定私有 evidence，但不暴露其指标或 Artifact reference。Invariant 要求 completed Study、pass decision、promoted Candidate、promotion 行、Run identity、Prompt hash/reference、decision hash 与 promoted revision 完全一致。

## 公开投影

Observation schema version 11 会在 CandidatePool、opt_val、dev、causal、finalist 与 continuation 事实旁包含脱敏 protected Evaluation 摘要、可选 promotion 摘要与可选公开 Completion Certificate。Protected Gate 启动 action 会暴露样本数、重复次数以及冻结的 evaluator provider/model。Protected Observation 摘要会暴露 Run 与 Candidate identity、`protected-v1`、状态、attempt、预算结算、pass/veto、稳定 reason code、decision hash，以及是否发生 promotion。它不会暴露 protected manifest identity、输入、期望输出、逐调用输出、聚合指标、evidence reference、阈值、worker 诊断或路径。Protected Tool settlement 与 Harness Job output 使用相同的脱敏 decision 字段集合。

Web 插件保持仅回放。它根据持久化 Tool 与 Session 记录展示已审批 Gate 请求、Job 关联、protected decision、promotion identity 和预算影响。它既不读取 SQLite 或 Artifact Store，也不提供浏览器侧 Gate、promotion 或 Job 控制操作。Agent 仍是唯一战略路由器：opt_val Selection 会把控制权交还 Agent，Agent 分别请求 Pareto selection 与独立 dev validation，再重新观测 `gate_ready`、决定是否请求 Gate、仅在受阻时等待返回的 Job，并在 settlement 后重新观测。

## 验证

Python 测试覆盖 protected manifest 规范化与完整性、唯一 finalist 与 lifecycle 检查、精确 reservation 算术、独立于审批的 Kernel 校验、pass 与 veto decision、私有 evidence hash、原子 promotion、公开脱敏、admission abandon、已绑定 Run 失败、部分调用记账、幂等重放、过期 attempt，以及复用已完成调用与 reservation 的 recovery。TypeScript 测试覆盖严格 Gate request/action/settlement 解析、公开 invariant、exact live Agent 与 Goal 绑定、approval-before-dispatch policy 行为、Job bind-before-worker、settlement-before-terminal、异常 promotion 拒绝、event 脱敏和 Web 投影。

组装后的无密钥与 snapshot 场景会运行 attach → Hypothesis → 有界 CandidatePool → 两个 opt_train Screen → Top-K → 两个 K=3 opt_val Evaluation → Pareto → K=3 独立 dev → 经批准的 protected Gate，直到 revision 22。它验证六个 Evaluation Job、全部已配置资源 reservation、私有 evaluator call 行、一个确定性 Gate decision、通过 fixture 上的一次原子 promotion、独立校验 hash 的 Artifact，以及模型可见输出与 Web 输出中不存在 protected 样本、期望输出、逐调用输出、指标和 evidence。带凭证的真实模型场景只接受带持久 continuation directive 的 evidence-grounded 失败分支，或 protected promotion。

## 考虑过的替代方案

**使用 Selection evidence 作为 promotion decision。** 不采用，因为自适应 Agent 可以观察 Selection 结果并针对它调整。Protected evidence 必须独立于研究循环。

**预留或启动 protected 工作后再请求审批。** 不采用，因为拒绝仍会消费稀缺预算或产生 protected 执行副作用。Tool Runtime 会在 Service 调用前询问。

**暴露 protected 聚合指标或 evidence reference。** 不采用，因为重复的聚合反馈能够泄漏 protected 集合属性，并把 Gate 变成另一项优化信号。公开输出只包含 decision 及其 opaque hash。

**让模型选择阈值、evaluator 设置或 promotion。** 不采用，因为这些值决定治理结果，而不是研究策略。部署配置和确定性 Kernel policy 负责这些值。

**在 Tool call 内同步运行 Gate。** 不采用，因为模型评估是长任务，需要取消、进程所有权、持久 checkpoint 和崩溃恢复。Harness Job 负责 lifecycle 协调，SQLite 保持事实权威。

**Selection 后自动请求 Gate。** 不采用，因为进入 Gate 是有成本、需要人工批准的战略动作。Selection 后归还控制权可以保留每个模型调用一次 mutation，并让 Agent 而不是隐藏 workflow 成为路由器。

## 影响

唯一 finalist 现在可以通过独立 protected、人工批准的决策点，并通过一个持久、可恢复、受预算约束的协议成为 Study 的晋级 Prompt。Protected 原始数据、输出、指标和 evidence 不会进入普通 Observation、Tool result、Job output 或 Web 展示，而 decision 与已晋级 identity 仍可审计。

成功 promotion 还会签发 [Promotion completion certificate and Goal policy](2026-08-26-promotion-completion-certificate-and-goal-policy.md) 定义的 Certificate，并可授权 `update_goal complete`。Kernel 仍不会自动执行 directive 的下一动作。[自主续行与 exhaustion 决策](2026-08-27-autonomous-multi-round-exhaustion-certificate.md)会调度后续 Agent Round 并证明硬预算耗尽；可写产品 Prompt Optimizer preset 或 Bundle 仍未发布。
