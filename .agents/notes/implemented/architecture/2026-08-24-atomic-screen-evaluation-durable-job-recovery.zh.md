# Agent Note: 原子 Screen Evaluation 与持久化 Job 恢复

Status: implemented

[English](2026-08-24-atomic-screen-evaluation-durable-job-recovery.md) | 中文

## Problem

持久化 Candidate 并不能证明其 Prompt 可用。Prompt Optimization 需要可执行的评估步骤，但 Harness Job 是进程内 lifecycle handle，不是持久化实验事实。在没有原子预算 reservation 的情况下派发工作会让并发 Run 超额使用资源，而把缺失 Job 直接视为实验失败又可能丢失进行中的决策或重复扣减同一工作。Evaluation 输出也必须保持盲化：模型可以接收聚合证据，但不能看到原始样本、逐样本输出、worker 诊断或文件系统路径。

## Decision

Python Kernel 负责每个 Screen 的持久化 Evaluation Run。SQLite schema version 7 保留 `evaluation_runs`、`evaluation_actions` 与 `budget_reservations`，并增加 Selection 专属持久输入和私有调用记录。`screen_candidate` 会在一个 `BEGIN IMMEDIATE` transaction 中校验 exact Controller Session 与 active Goal、Study revision 与状态、已物化 Candidate、Study 内证据、封闭的 `static-v1` profile、幂等键和可用 episode 预算。该 transaction 会在外部执行开始前创建一个 Run 与首个 attempt、预留一个 `episodes` 单位、将 Study 转为 `job_running` 并递增 revision。

TypeScript Local Provider 只会在持久化 preparation 完成后启动 `prompt-optimization-evaluation` Harness Job。它会在运行 worker 前把返回的进程内 Job ID 绑定到 attempt，并追加唯一的 `prompt-optimization/evaluation-job` Session Event，用于关联 action、Run、Candidate、attempt、Job、Session、Goal 和 revision 转换。持久化 Evaluation Run 是权威事实；Job registry 只负责当前进程中的取消、完成通知和输出收集。

仓库自有的 `static-v1` worker 通过私有 Artifact Store 读取 Candidate Prompt 字节，并生成确定性结构指标与内容寻址的聚合 Evidence Artifact。它不调用模型，也不访问 protected evaluation 数据。Provider 会先提交 `evaluation_settle`，再允许 Harness Job 进入终态。成功 settlement 会提交 episode reservation 与证据；所有者取消、worker 超时或 worker 失败会记录稳定原因并释放 reservation。如果 Job admission 或绑定在发布前失败，`evaluation_abandon` 会把 Run 标记为 failed、释放 reservation、让 Study 返回 `exploring` 并递增 revision。

`prompt_optimization_recover` 是独立模型动作，只处理 Session 记录的 Job 已消失或进入终态且可恢复的非终态 Run。恢复会保留 Run 与 reservation、递增 attempt、创建新的 recovery action，并绑定新的进程内 Job。匹配的 active Job 会以 `EVALUATION_ALREADY_RUNNING` 拒绝恢复；running action 重放时若 Job 已消失或进入终态，则需要通过 `EVALUATION_RECOVERY_REQUIRED` 显式恢复。Provider dispose 不会取消已接受 Job，因为发布后工作所有权已交给 Job lifecycle。

Observation schema version 5 投影持久化 Screen 与 Selection Evaluation 摘要和预算 `used`、`reserved` 与 `remaining`。它只暴露 Run 与 Candidate identity、profile、状态、attempt、聚合指标或稳定 reason code、opaque evidence reference 和 reservation 状态。Web 插件渲染相同的 Session 重建字段，绝不会查询 SQLite 或 Artifact Store。

该决策扩展了 [Candidate 与 Artifact 基础](2026-08-23-candidate-artifact-foundation.md)，并复用 [Controller Lease Session 与 Goal 绑定](2026-08-22-controller-lease-session-goal-binding.md)。独立的[原子 Selection Evaluation](2026-08-24-atomic-selection-evaluation.md)在 Screen 前置条件之上增加非 protected 配对质量比较；protected evaluation、Gate 或晋级裁决、完成证书与自动多轮 continuation 仍然缺失。

## Verification

Python 测试覆盖 preparation、reservation 算术、幂等重放与冲突、绑定、成功与失败 settlement、取消、abandon、recovery、过期 attempt、聚合证据持久化和 protected 数据排除。Service invariant 覆盖 Run/Candidate 关系、`job_running` 一致性、reservation 总量、终态字段和唯一匹配 Evaluation Job Session Event。Local Provider 测试使用真实 Python 子进程与 fake Job registry 验证 bind-before-worker、settlement-before-terminal、取消、超时与 worker 失败分类、admission rollback、active Job recovery 拒绝、recovery-required Job 进入终态后的同进程恢复和重启式恢复。Tool 测试覆盖封闭的 Screen 与 recovery schema。无密钥 Loader 与 snapshot 场景验证截至 revision `8` 的 Screen 片段；完整组装场景随后运行 Selection 到 revision `10`，每个 Evaluation 对应一条 Job 关联 event，并验证多资源预算提交、私有 Selection 调用记录，以及独立 hash 校验的 Candidate 与 Evaluation Artifact。

## Alternatives considered

**使用 Harness Job 作为持久化 Evaluation 权威。** 不采用，因为 Job identity 与内存状态不能跨进程重启存活，也不负责 Study revision、证据或预算事实。

**在 Job 派发后预留预算。** 不采用，因为并发请求可能根据同一剩余余额启动工作，并留下没有资源归属的已接受 Job。

**在同一个 Tool call 中运行 Candidate 物化与 Screen。** 不采用，因为两者属于不同战略决策和失败域。物化后把控制权交还 Agent，能够保持每次调用只有一个研究 mutation，并让 Agent 决定 Candidate 是否值得评估。

**自动重启每个缺失 Job。** 不采用，因为缺失检测与重试时机需要当前 Controller 显式决策。自动重启可能重复外部工作，或在崩溃后掩盖操作者意图。

**为调试暴露 worker 输出或路径。** 不采用，因为诊断与存储位置不是研究证据，并且可能泄漏 protected 或部署相关数据。只有聚合指标、稳定 reason code 与 opaque Artifact reference 可以跨越模型可见接口。

## Consequences

Controller 所有的 Candidate 可以产生一个持久、受预算约束的 Screen Evaluation，其 identity 与 settlement 能在 Job 丢失后继续存在。成功、取消、失败与 admission 失败路径都会对 episode 恰好记账一次，恢复会创建另一个 attempt，而不会重复 Run 或 reservation。Agent 会收到异步协调所需的 Job handle，并且必须在完成后重新观测权威 Study。

Screen 仍只证明确定性结构属性；独立 Selection 协议增加非 protected 质量证据，但不会改变这一含义。恢复仍需显式触发，Job registry 不能重建丢失进程；在 protected evaluation、Gate 与晋级 Policy、完成证书和自主多轮控制实现前，开发 Preset 仍不会成为产品能力。
