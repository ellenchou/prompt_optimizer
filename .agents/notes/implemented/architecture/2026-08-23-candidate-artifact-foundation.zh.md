# Agent Note: Candidate 与 Artifact 基础

Status: implemented

[English](2026-08-23-candidate-artifact-foundation.md) | 中文

## 问题

[Hypothesis Ledger](2026-08-20-hypothesis-ledger-vertical-slice.md) 记录要验证什么，但持久化优化闭环还需要稳定 Candidate identity、精确 Prompt 内容 identity、父代 lineage 和可恢复写协议，之后才能开始评估。把 Prompt 文本直接存入 action ledger 会混合审计元数据与大块内容，而 SQLite 和文件系统对象无法处于同一个名义 transaction 中。模型选择的 Candidate 还必须精确消费一次硬预算，并继续受 [Controller Lease](2026-08-22-controller-lease-session-goal-binding.md) 约束。

## 决策

SQLite schema version 4 引入 `candidate_actions`、`candidates`、`candidate_parents` 和 `artifact_objects`；schema version 16 在持久化 Screen、Selection、protected Gate、decision 与 promotion 记录旁继续保留这些表。Kernel 根据 Study 与幂等 identity 确定性生成 `CandidateActionId` 和 `CandidateId`。Candidate 行绑定一个可修改 Hypothesis、有序父代集合、派生 generation、一个 Prompt Artifact reference 及其精确 SHA-256、创建 action 和已提交 Study revision。即使使用不同幂等键，同一 Study 也会拒绝 Prompt 字节完全相同的第二个 Candidate。

私有内容寻址 Artifact Store 是 Candidate Prompt payload 的权威存储。Reference 是对准确 UTF-8 字节计算得到的 `artifact:sha256:<digest>`，文件路径仅在存储内部根据 digest 派生。SQLite 保存 reference、digest、media type、字节数和创建 action，但不保存 Prompt 文本。Observation schema version 11 会投影 Candidate identity、Hypothesis、状态、generation、父代、Prompt digest 和 Artifact reference，但不读取或返回内容与文件系统路径。按照仓库的模型可见内容日志规则，模型提交的 Tool 参数仍保留在 Session 日志中。

`materialize_candidate` 围绕文件写入采用可恢复的两段 transaction 协议。第一个 `BEGIN IMMEDIATE` transaction 会检查幂等重放、不存在其他 prepared Candidate action、Study revision 与生命周期、exact Session/Goal Lease 所有权、可修改 Hypothesis 状态、父代存在性、evidence 作用域、重复 Prompt 内容和剩余 `candidates` 预算，然后记录 `prepared` action。Artifact Store 原子写入或验证 immutable object，并拒绝 symbolic link、Windows reparse point、非私有对象、identity 变化以及 hash 或大小不一致。第二个 `BEGIN IMMEDIATE` transaction 会再次检查 prepared action、revision、Lease、Artifact 元数据和预算，然后提交 Candidate、父代行、Study Artifact 作用域、一个预算单位、action 结果和下一 revision。匹配的重试会恢复或重放动作；其他 mutation 会收到 `ACTION_IN_PROGRESS`，不能越过该动作。

TypeScript Service Definition 新增带品牌的 `ArtifactRef`、`CandidateId` 和 `CandidateActionId` 值、Candidate frontier 与 action 类型、`commitExperiment(agent, request)` 和 `prompt-optimization/candidate-committed`。Local Provider 提供可信 Session 与 Goal 事实，调用 Python `experiment` RPC，严格解析返回字段，验证 identity、lineage、Prompt hash、operation 和 revision 与请求一致，然后发出 event。模型 Consumer 新增非并发安全的 `prompt_optimization_experiment`；其封闭联合类型接受 Episode 创建、Candidate 物化、Screen、Top-K、opt_val Selection、Pareto selection 与独立 dev evaluation；其中物化分支会在调用 Service 前拒绝非法 identity、重复或过多父代、过短或超出字节限制的 Prompt、畸形 evidence reference 和空 rationale。

[Web 展示](../feature/2026-08-22-prompt-optimization-web-presentation.md) 保持仅回放。观测行展示 Candidate frontier 元数据，专属 Candidate action 行展示 identity、lineage、Artifact reference 与 hash、预算余量和 revision 转换。它的专属摘要不渲染 Candidate Prompt 文本，也不读取 SQLite 或 Artifact 文件；共享 Tool 检查面板可以显示 Session 日志已经保留的原始参数。

Candidate 物化本身不会运行评估。独立的 [Screen 与恢复](2026-08-24-atomic-screen-evaluation-durable-job-recovery.md)协议会在另一个由模型选择的动作中使用已提交 Candidate identity，而 [Candidate 漏斗与 continuation](2026-08-25-evidence-grade-candidate-funnel-and-continuation.md)负责 Episode ordinal、ranking、finalist 与 continuation 语义。

## 验证

Python 测试覆盖确定性 identity、准确 Artifact 字节与 hash、lineage generation、重复 Prompt 拒绝、Controller 与 Hypothesis 检查、外域引用、protected 内容拒绝、硬预算原子性、幂等重放、prepared action 恢复、Artifact 缺失或篡改检测、POSIX symlink 拒绝、Windows reparse metadata 以及 junction 与文件 symlink 集成、权限拒绝、目录同步，以及稳定的非法 Unicode 错误。TypeScript 测试覆盖严格 wire 解析、请求与响应 identity 绑定、重复和冲突的 Controller Session Event、进程内重放抑制与 listener 失败后的重试、稳定错误映射、Candidate invariant、Tool 校验、真实 Python 子进程持久化和私有 Artifact 验证。无密钥 Loader 场景会在独立动作中完成 Candidate 物化，再进入 Screen 协议，并独立检查 Session JSONL、SQLite schema version 16、Candidate 行、action audit、预算使用、Artifact metadata 和文件 hash。TypeScript 与 Python SDK 的 expected output 都携带真实的 `prompt-optimization/controller-change`、`prompt-optimization/evaluation-job` 和不含私有数据的 evaluator request event。浏览器 replay 运行组装后的 Prompt Optimization Tool 序列，确认专属行省略 Prompt、共享检查面板和 Session Tool 参数保留原文，并在刷新后重建这些行。

## 考虑过的替代方案

**把 Candidate Prompt 文本保存在 SQLite 中。** 不采用，因为 action 与关系存储需要紧凑、可查询的 identity 和审计事实，而 immutable content 应位于可独立验证 digest 的内容寻址对象存储中。

**先写 Artifact，再记录意图。** 不采用，因为崩溃会留下没有持久 action identity 或恢复决策的对象。Prepared 记录会在外部 I/O 前建立所有权和预期元数据。

**先提交 SQLite，再写 Artifact。** 不采用，因为观测可能暴露缺少必要内容对象的 Candidate。只有 Artifact 完成写入并通过验证后，Candidate 才可见。

**让模型选择 Candidate 或 Artifact identity。** 不采用，因为调用方选择的内容 identity 可能与字节不一致，也可能造成碰撞或伪造 lineage。Kernel 从可信 action 和内容输入派生两种 identity。

**在同一个 Tool call 中启动评估。** 不采用，因为物化与评估属于不同战略和失败域。Candidate 提交后把控制权交还 Agent，能够保留每次调用只有一个 mutation，并把 Harness Job、预留、取消和恢复语义留给下一项协议。

**把已提交 Candidate 预算单位当作通用预留系统。** 不采用，因为同步物化没有需要预留的长时资源区间。评估需要独立的预留、提交和回滚记录，不能复用这次计数器更新。

## 影响

Controller 所有的 Hypothesis 现在可以产生具有确定性 identity、显式 lineage、immutable Prompt 内容、可独立验证元数据、精确幂等重放和一次原子硬预算扣减的持久 Candidate。Observation 与 Web replay 能解释该 Candidate，而不暴露 Prompt 内容或存储路径。

两段 transaction 协议会在 Candidate action 处于 prepared 时阻止其他 Study mutation；Candidate 恢复仍要求使用相同幂等请求重试。Artifact 垃圾回收和遗留 Candidate action 管理仍是后续决策。异步 Screen 执行、Selection 比较、多资源 reservation、私有 evaluator call checkpoint 与丢失 Job 恢复由独立的 [Screen](2026-08-24-atomic-screen-evaluation-durable-job-recovery.md)、[Selection](2026-08-24-atomic-selection-evaluation.md)和 [Candidate 漏斗](2026-08-25-evidence-grade-candidate-funnel-and-continuation.md)决策负责；protected evaluation 与 promotion 由[受治理 Gate 决策](2026-08-25-protected-evaluation-governed-promotion.md)负责。Promotion 与硬预算 exhaustion Certificate 分别由后续的 [Goal 完成](2026-08-26-promotion-completion-certificate-and-goal-policy.md)和[自主 exhaustion](2026-08-27-autonomous-multi-round-exhaustion-certificate.md)决策治理。