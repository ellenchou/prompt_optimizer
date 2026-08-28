# Agent Note: 原子 Screen Evaluation 与持久化 Job 恢复

Status: implemented

[English](2026-08-24-atomic-screen-evaluation-durable-job-recovery.md) | 中文

## Problem

持久化 Candidate 并不能证明其 Prompt 可用。Prompt Optimization 需要可执行的评估步骤，但 Harness Job 是进程内 lifecycle handle，不是持久化实验事实。在没有原子预算 reservation 的情况下派发工作会让并发 Run 超额使用资源，而把缺失 Job 直接视为实验失败又可能丢失进行中的决策或重复扣减同一工作。Evaluation 输出也必须保持盲化：模型可以接收聚合证据，但不能看到原始样本、逐样本输出、worker 诊断或文件系统路径。

## Decision

Python Kernel 负责每个 Screen 的持久化 Evaluation Run。SQLite schema version 16 在后续 Selection、dev、protected、Gate 与 promotion 事实旁保留 `evaluation_runs`、`evaluation_actions`、`budget_reservations`、可信 Screen 输入和私有调用结果。面向模型的 `opt-train-screen-v1` 请求会在一个 `BEGIN IMMEDIATE` transaction 中校验 exact Controller Session 与 active Goal、Study revision 与状态、已物化 Candidate、Study 内证据、可信 Screen manifest、冻结 evaluator route、幂等键和可用硬预算。该 transaction 会在外部执行开始前创建一个 Run 与首个 attempt、预留 `episodes`、`model_calls` 和 `screening_samples`、将 Study 转为 `job_running` 并递增 revision。封闭的 `static-v1` profile 仅保留为内部确定性测试路径，并且只预留 `episodes`。

TypeScript Local Provider 只会在持久化 preparation 完成后启动 `prompt-optimization-evaluation` Harness Job。它会在运行 worker 前把返回的进程内 Job ID 绑定到 attempt，并追加唯一的 `prompt-optimization/evaluation-job` Session Event，用于关联 action、Run、Candidate、attempt、Job、Session、Goal 和 revision 转换。持久化 Evaluation Run 是权威事实；Job registry 只负责当前进程中的取消、完成通知和输出收集。

模型驱动的 Screen worker 只取得冻结请求模板与缺失的配对调用坐标，通过 exact Agent model route 调用 checkpoint 与 Candidate 两个 arm，并在 settlement 前私下 checkpoint 每个已接受输出。Kernel 解析输出，计算 Boundary F1、exact match、hard validity、combined score、regression count 与确定性 Screen utility，然后写入一个内容寻址聚合 Evidence Artifact 和 pass 或 reject 原因。仓库自有的 `static-v1` worker 仍可用于不调用模型的内部确定性测试。Provider 会先提交 `evaluation_settle`，再允许 Harness Job 进入终态。成功 settlement 会提交已消耗资源与 evidence；所有者取消、worker 超时或 worker 失败会保留已完成调用的扣减并释放未使用 reservation。如果 Job admission 或绑定在发布前失败，`evaluation_abandon` 会把 Run 标记为 failed、释放全部 reservation、让 Study 返回 `exploring` 并递增 revision。

`prompt_optimization_recover` 是独立模型动作，只处理 Session 记录的 Job 已消失或进入终态且可恢复的非终态 Run。恢复会保留 Run 与 reservation、递增 attempt、创建新的 recovery action，并绑定新的进程内 Job。匹配的 active Job 会以 `EVALUATION_ALREADY_RUNNING` 拒绝恢复；running action 重放时若 Job 已消失或进入终态，则需要通过 `EVALUATION_RECOVERY_REQUIRED` 显式恢复。Provider dispose 不会取消已接受 Job，因为发布后工作所有权已交给 Job lifecycle。

Observation schema version 11 投影持久化 Screen、Selection 与 protected Evaluation 摘要，以及预算 `used`、`reserved` 与 `remaining`。Screen 与 Selection 暴露 Run 和 Candidate identity、profile、状态、attempt、聚合指标或稳定 reason code、opaque evidence reference 与 reservation 状态。Protected 结果只暴露公开 Gate decision，不包含私有指标或 evidence。Web 插件渲染相同的 Session 重建字段，绝不会查询 SQLite 或 Artifact Store。

该决策扩展了 [Candidate 与 Artifact 基础](2026-08-23-candidate-artifact-foundation.md)，并复用 [Controller Lease Session 与 Goal 绑定](2026-08-22-controller-lease-session-goal-binding.md)。[Evidence-grade Candidate 漏斗与 continuation](2026-08-25-evidence-grade-candidate-funnel-and-continuation.md)负责 Screen Top-K、Pareto、独立 dev、causal evidence 与 continuation 语义；[原子 Selection Evaluation](2026-08-24-atomic-selection-evaluation.md)负责配对 opt_val checkpoint；[Protected Evaluation 与受治理晋级](2026-08-25-protected-evaluation-governed-promotion.md)把持久 Job 与恢复模式应用于经批准的 Gate。Completion 授权与自动多轮执行由后续的 [Certificate policy](2026-08-26-promotion-completion-certificate-and-goal-policy.md)和[自主 exhaustion](2026-08-27-autonomous-multi-round-exhaustion-certificate.md)决策负责。

## Verification

Python 测试覆盖 preparation、reservation 算术、幂等重放与冲突、绑定、成功与失败 settlement、取消、abandon、recovery、过期 attempt、聚合 evidence 持久化和 protected 数据排除。Service invariant 覆盖 Run/Candidate 关系、`job_running` 一致性、reservation 总量、终态字段和唯一匹配 Evaluation Job Session Event。Local Provider 测试使用真实 Python 子进程与 fake Job registry 验证 bind-before-worker、settlement-before-terminal、取消、超时与 worker 失败分类、admission rollback、active Job recovery 拒绝、recovery-required Job 进入终态后的同进程恢复和重启式恢复。Tool 测试覆盖封闭的 Screen、Gate 与 recovery schema。无密钥 Loader 与 snapshot 场景会执行两个模型驱动 Screen Job、确定性 Top-K、两个 K=3 opt_val Job、Pareto selection、一个 K=3 dev Job和经批准的 protected Gate，直到 revision `22`；每个 Evaluation 对应一条 Job 关联 event，并验证多资源预算提交、私有 evaluator call 记录、确定性 promotion，以及独立 hash 校验的 Candidate 与 Evaluation Artifact。

## Alternatives considered

**使用 Harness Job 作为持久化 Evaluation 权威。** 不采用，因为 Job identity 与内存状态不能跨进程重启存活，也不负责 Study revision、证据或预算事实。

**在 Job 派发后预留预算。** 不采用，因为并发请求可能根据同一剩余余额启动工作，并留下没有资源归属的已接受 Job。

**在同一个 Tool call 中运行 Candidate 物化与 Screen。** 不采用，因为两者属于不同战略决策和失败域。物化后把控制权交还 Agent，能够保持每次调用只有一个研究 mutation，并让 Agent 决定 Candidate 是否值得评估。

**自动重启每个缺失 Job。** 不采用，因为缺失检测与重试时机需要当前 Controller 显式决策。自动重启可能重复外部工作，或在崩溃后掩盖操作者意图。

**为调试暴露 worker 输出或路径。** 不采用，因为诊断与存储位置不是研究证据，并且可能泄漏 protected 或部署相关数据。只有聚合指标、稳定 reason code 与 opaque Artifact reference 可以跨越模型可见接口。

## Consequences

Controller 所有的 Candidate 可以产生一个持久、受预算约束的 Screen Evaluation，其 identity 与 settlement 能在 Job 丢失后继续存在。成功、取消、失败与 admission 失败路径都会对 episode 恰好记账一次，恢复会创建另一个 attempt，而不会重复 Run 或 reservation。Agent 会收到异步协调所需的 Job handle，并且必须在完成后重新观测权威 Study。

主要 Screen 会产生低成本的经验性 opt_train evidence 与确定性准入 decision；它不会选择 finalist，也不会授权 promotion。恢复仍需显式触发，Job registry 不能重建丢失进程；成功或耗尽完成会结合 [Certificate policy](2026-08-26-promotion-completion-certificate-and-goal-policy.md)与[自主多轮准入](2026-08-27-autonomous-multi-round-exhaustion-certificate.md)。开发组合仍不是产品级包装。