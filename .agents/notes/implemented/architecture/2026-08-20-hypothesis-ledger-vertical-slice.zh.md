# Agent Note: Hypothesis Ledger 纵向闭环

Status: implemented

[English](2026-08-20-hypothesis-ledger-vertical-slice.md) | 中文

## 问题

Prompt Optimizer 需要第一项可写能力，在不授予实验、Candidate、预算、晋级或 protected 数据权限的前提下，向模型提供有界研究权限。同一能力还必须在真实 Loader、agent loop、工具、子进程、Python、SQLite、Session Event 和持久化路径上保留早期盲化观测保证。通用子进程或 workflow 启动会让模型选择执行细节，并把战略转换隐藏在一次调用内。

## 决策

该能力保持为包含三个 package 的 seam。`@deepseek-ai/dsh-prompt-optimization` 负责 `ctx.promptOptimization`、盲化观测类型、判别式假设请求联合、带品牌的 Study／hypothesis／action identity、稳定错误，以及观测／动作 invariant。`@deepseek-ai/dsh-prompt-optimization-local` 负责子进程生命周期与严格 wire 解析。`@deepseek-ai/dsh-tool-prompt-optimization` 负责两个模型工具及其固定指引。本仓库自有的 Python package 是 Study 与 Hypothesis Ledger 事实的唯一权威。

SQLite schema 版本 2 保存带目标 cluster 数组、evidence reference 数组和 rationale 的假设，并为每项修改动作保存 canonical 请求、canonical 结果、请求 hash、operation、hypothesis identity，以及被消费和提交的 revision。该 pre-release 格式不提供版本 1 migration：打开旧数据库会失败，可信部署必须 bootstrap 新数据库。

`commitHypothesis` 接受封闭的 `propose`/`revise`/`retire` 联合类型。每个请求都要求正 `expectedRevision`、可重试的 `idempotencyKey`、调用方拥有的 `HypothesisId`、至少一个 Study 内 evidence reference，以及有界 rationale。Propose 与 revise 还要求有界 statement、有界且非平凡的拒绝条件，以及至少一个 Study 内失败 cluster；retire 会拒绝这些替换字段并产生显式 `retired` 状态。这些检查建立结构与作用域保证，但不声称在语义上证明自然语言陈述具有科学可证伪性。

一个 `BEGIN IMMEDIATE` 事务完成同 key 重放检查、revision fence、Study 生命周期与动作权限检查、请求校验、账本修改、canonical 审计持久化和单步 Study revision 递增。完全相同的重试即使在 revision 已前移后也会返回存储结果；同 key 下的不同请求以 `IDEMPOTENCY_CONFLICT` 失败。成功结果携带稳定的 `HypothesisActionId`、受影响假设、结果状态，以及精确的前后 revision。

`allowed_actions` 根据权威 Study 事实派生。`ready` 或 `exploring` Study 授予 `propose_hypothesis/execute`；实验与停止方向保持 `suggest_only`，不可写 Study 状态不授予假设动作。Service invariant 只允许假设执行权限，并拒绝可执行的实验或停止方向。

盲化观测投影聚合事实、假设摘要、预算计数器、动态动作权限和 opaque artifact。它排除原始样本、逐样本输出、protected 指标、进程诊断和路径。Store 只在构造公开值之后读取 protected 行，以拒绝字面 canary 包含；protected 行不会进入投影。

Consumer 暴露 `prompt_optimization_observe` 和非并发安全的 `prompt_optimization_hypothesis`。写工具要求显式 identity、revision、幂等、evidence 和 rationale 字段，执行 operation 专属结构检查，并返回完整动作 revision 转换。每次成功读取与写入都会发出对应 typed event，普通 `tool/call` 和 `tool/result` Session Event 则保留模型可见证据。

写权限仍限于开发用途。`examples/prompt-optimizer/` 包含可运行组合、scripted model、无密钥 e2e、正式 `test:snapshot` 场景和自跳过的真实模型 e2e。仓库不发布可写 Prompt Optimizer preset，因为 Controller Lease 与 Harness Session/Goal 绑定尚不存在；这些机制是产品暴露的前置条件，而不是当前账本已经具备的属性。

独立性 gate 会扫描 package、Python 和示例根目录中的源码软链接与原 Prompt 优化仓库引用。运行时 executable、数据库路径、seed 和工作目录仍属于可信部署配置，而不是模型参数。

## 测试

Python 标准库测试覆盖 schema 版本拒绝、版本 2 列、严格 RPC 字段、提交与重放、冲突幂等 payload、过期 revision、调用方 identity、revise／retire 状态转换、动态动作权限、未知 cluster、非法 artifact、必需 evidence、拒绝条件结构检查、失败时不残留动作行、protected canary 变体，以及 POSIX／Windows／UNC／file 路径拒绝。

TypeScript 测试覆盖观测与动作 invariant、精确 revision 转换、可执行权限限制、严格动作解析、稳定错误映射、真实子进程提交与重放、retire 状态、operation 专属工具校验、HMR dispose 和两个注册工具。无密钥 e2e 与 snapshot 通过真实 Loader 组合运行 observe → commit → observe，检查持久化 Session Event，并在进程退出后查询 SQLite。真实模型 e2e 在有 key 时使用相同的外部 SQLite 断言。

## 考虑过的替代方案

**暴露旧 Python workflow 或通用子进程命令。** 不采用，因为 executable、路径和路由选择会跨越模型边界，仓库也会依赖未声明的外部状态。

**在 TypeScript 中另行实现 Study 状态。** 不采用，因为两套持久化权威会在实验协议出现前发生分歧；TypeScript 只校验传输并投影 Python 拥有的事实。

**由 Kernel 分配 hypothesis identity。** 不采用，因为调用方拥有的 identity 使重试保持确定性，也让 Kernel 能够拒绝重复或外部条目，而不引入隐藏命名行为。

**把文本启发式当作语义可证伪性校验。** 不采用，因为有界文本检查无法建立科学含义。API 将该字段称为拒绝条件，并且只承诺结构校验。

**立即在产品 preset 中发布可写工具。** 不采用，因为 revision fence 无法确定哪个 Harness Session 或 Goal 控制 Study。开发示例用于证明能力，Controller Lease 仍然延后。

**直接跳到实验执行。** 不采用，因为 Job、预算预留、Candidate、恢复和 protected 评估需要独立的持久协议。账本先证明一个原子战略写动作。

## 影响

Prompt Optimizer 可以持久记录一次由模型选择的研究修改，而确定性代码保留 revision、生命周期、引用、数据暴露和审计权限。重放保持完全一致，冲突重试失败关闭，retire 与无定论 evidence 可以区分，每次成功动作都会通过新观测把控制权交还模型。

该切片有意放弃产品可用性与实验进度。Candidate 生成、硬预算写入、Controller Lease、Harness Session/Goal 所有权、Job、恢复、Gate、证书和晋级仍然缺失。未来的可写 preset 必须新增控制器所有权，不能原样复用该开发组合。
