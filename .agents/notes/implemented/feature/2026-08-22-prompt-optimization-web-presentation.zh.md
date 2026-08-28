# Agent Note: Prompt Optimization Web 控制与展示

Status: implemented

[English](2026-08-22-prompt-optimization-web-presentation.md) | 中文

## Problem

Prompt Optimization 开发切片会持久化 Controller 命令和模型 Tool 结果，但通用 transcript 难以直观看到 Study revision、Controller 状态、Hypothesis、Candidate lineage、Evaluation Run、Harness Job、预算结算、聚合证据和 protected 数据排除声明。可信 seed 文件也使用户无法通过既有 Web 流程使用真实 Workspace 数据集创建 Study。在跨 Study 发现与页面级 Goal 治理读取模型完成前建设独立 Dashboard，会形成另一套不完整的产品模型；允许浏览器任意修改则可能让 UI 成为进行中 Study 状态的另一个权威来源。

浏览器已经负责 Session 创建、Workspace 选择、Agent Preset 选择、命令投影、按 Tool 键控的行、共享 `@` 候选菜单和通用 Job 展示。开发体验需要复用这些既有机制，同时不能把未完成的 Prompt Optimizer 发布为产品 Preset，也不能改变自主研究架构。

## Decision

`@deepseek-ai/dsh-client-ui-prompt-optimization` 负责一项人工控制和持久化展示。它为 `prompt-optimizer` Session 注册四 split 导入 Dock，为 `prompt_optimization_observe`、`prompt_optimization_hypothesis`、`prompt_optimization_experiment`、`prompt_optimization_directive`、`prompt_optimization_request_gate` 和 `prompt_optimization_recover` 注册键控视图，并为已提交数据集导入与 `/prompt-optimizer` 的 `command/run` 输入注册 Conversation Definition。

导入 Dock 只在 Session 属于某个 Workspace 且所选 Preset 为 `prompt-optimizer` 时显示。每个 split 按钮都会通过 Prompt Optimization 自有 source 打开共享 `@` 菜单。候选标签只公开 Workspace 相对 `.jsonl` 路径和大小；opaque handle 保留在 Session-local controller 中。Preview 向 Host Remote 准确发送四个 handle，只显示计数、问题总数、内容 hash、重叠摘要和最小预算。Commit 使用由短期 preview identity 派生的稳定重试键，通过 Host Provider 创建一个 Study，追加一条脱敏 `prompt-optimization/datasets-imported` Session Event，并锁定 Dock。

展示路径只读取从 Session 日志重建的不可变 Tool 调用／结果节点、命令 event 和数据集导入 event。它不读取 SQLite 或 Artifact 文件，不从 assistant 文本推断控制状态，也不保留第二份 Study 模型。严格解析器接受已知持久化结果；格式异常的历史值会展示明确的无法识别状态，失败会保留持久化错误码与文本，模型生成文本始终作为惰性 React 内容处理。页面刷新会重建相同展示，而不会再次执行导入、Controller、Hypothesis、Episode、Candidate、Screen、Top-K、Selection、Pareto、dev、directive、Gate、promotion 或 recovery 动作。

Observation 行会展示 CandidatePool Episode 与 ranking、Candidate frontier identity 与 lineage、Screen、opt_val 和 dev 聚合 evidence、causal 与 finalist decision、continuation directive、protected Gate 的 pass/veto metadata、promotion identity、预算结算，以及 used/reserved/remaining 计数。Candidate 行会展示 identity、lineage、Artifact reference 与 hash、预算影响和 revision 转换，但不显示 Candidate Prompt 内容。Screen、Selection、dev、Gate 与 recovery 行会关联持久化 Evaluation Run、Candidate、scope、profile、attempt、进程内 Harness Job、状态、相关 reservation、evaluator route 和 revision 转换。Protected 行不会增加 protected 指标、evidence、manifest identity、输入、期望输出、evaluator prompt、逐调用输出、worker 诊断或文件系统路径。数据集行不会增加 source handle、source fingerprint、路径、原始记录或 protected 内容。共享 Tool 检查面板仍可显示 Session 日志保留的模型提交参数。

已发布 Web Bundle 会加载该插件，但导入 Dock 在 `prompt-optimizer` Session 之外保持休眠，没有匹配 event 的组合也不会出现额外 transcript 行。数据集导入为既有 Prompt Optimization Service 增加生成的 Host Remote，并复用 `conversation.input.dock`、共享 `@` source registry 和 `conversation.chat.node`；它不会增加另一套 Web-only 状态服务。Prompt Optimization Provider 位于 Host plane，使浏览器 Remote 与 Preset 所选 Consumer 共用一个按 Session 建模的 Store；Preset 继续只拥有模型 Tool 与 policy。

开发入口 `pnpm run demo:prompt-optimizer:web` 使用隔离 Harness home 启动已发布 Web 应用，并且只在该 home 中安装 `Prompt 自优化（实验）`。既有 Agent Preset 选择器允许在 Session 为空时选择，Session 开始后只读展示已选择的 Preset。Overlay 会挂载 Goal Round Driver 与 Prompt Optimization autonomy policy，使实验 Preset 能够跨原子研究 Round 续行，并通过 promotion 或 exhaustion Certificate 完成 Goal。普通产品 Preset 清单不包含这一实验组合。

真实 Web composition 测试使用实际的 Agent Preset Loader、命令 registry、Prompt Optimization Host Provider、生成 Remote、Python Kernel、Workspace registry、SQLite Store、Artifact Store、Session 日志、审批流程、共享 `@` 菜单和浏览器 Bundle。测试把四个 JSONL 文件导入为 revision 1，验证只有一条脱敏导入 event 且没有路径或 protected 内容泄漏，然后运行 Controller attach、审批、双 Candidate Screen Top-K、opt_val Selection、Pareto、独立 dev、directive、Gate、promotion、Completion Certificate、Goal 完成与刷新重建。组件测试固定 opaque handle 保留、重试 identity、Workspace 切换、取消、source 注册、Dock 锁定、event replay、Observation schema version 11、公开 Certificate 投影、多资源 reservation 展示和 Evaluation 摘要。

## Alternatives considered

**增加 Prompt Optimization Dashboard 和 Host 查询 API。** 不采用，因为当前领域缺少稳定的跨 Study 发现与页面级 Goal 治理读取模型。Dashboard 要么暴露不完整流程，要么要求自主闭环尚未使用的推测性 API。

**让所有数据集导入都留在浏览器之外。** 不采用，因为 Workspace 选择和人工分配四类数据角色属于产品输入，而不是自主研究 decision。受限 Remote 可以保留 exact-live-Agent 与 Workspace 检查，同时避免手工编辑 seed。

**让浏览器执行任意 Study 修改或直接读取 SQLite。** 不采用，因为 Kernel 负责 Study 事实，模型 Tool 或人工命令负责进行中的研究动作。浏览器唯一写操作是受 preview fence 保护的 Study 创建；Controller、Hypothesis、Candidate、Evaluation、Gate、promotion 与完成权限保留在原有路径。

**把 Prompt Optimization 表示为可变 Web 模式开关。** 不采用，因为能力集合属于 Agent Preset 组合，而不是展示状态。复用 Preset 选择可以保留唯一组合权威，以及已开始 Session 不能切换运行时能力的既有规则。

**把实验 Preset 发布到产品清单。** 不采用，因为该组合仍属于开发与验证基础设施，而不是受支持的产品 preset。产品包装、默认值、生命周期支持和升级策略需要独立决策。

**把 Prompt Optimization Provider 放进 Preset。** 不采用，因为生成的浏览器 Remote 会从 Host context 解析 Service，无法寻址 entry-local preset realm。单一 Host Provider 仍可按准确 Agent、Session、Goal 与 Workspace identity 隔离，而 Preset 只负责选择 Consumer。

**把 source handle 或路径写入 Session 日志。** 不采用，因为 handle 是短期 authority token，绝对路径会泄露 Host 状态。持久化导入 event 只保留 Study、revision、Workspace、计数与 action identity。

## Consequences

用户可以选择实验 Prompt Optimization 组合，把真实 Workspace JSONL 文件分配给四个数据角色，预览校验与最小预算，创建 revision 1 Study，并在正常会话流中检查 Controller acquire、盲化观测、revision 转换、Hypothesis 与 Candidate 提交、Evaluation Run 与 Job 关联、普通聚合证据、protected Gate decision、promotion identity、预算 reservation 与 settlement、允许动作和 protected 数据排除声明。Session 日志仍是 UI 回放输入，因此刷新后会保留已提交导入和研究展示。

浏览器导入控制不会增加模型 token、prompt section、Tool schema 或 KV-cache 变化。它只授予从有界 Workspace source 人工创建 Study 的能力：`/prompt-optimizer` 仍是 Controller 命令，研究写入仍是由 Kernel 校验的模型 Tool 调用，浏览器不会成为 Study Controller 或 protected 数据读取方。

Web 体验仍然有意保持窄范围。它不提供 Study 发现页面、交互式 Candidate 对比工作区、直接 Job 控件、浏览器侧 Gate 或 promotion 控件，或页面级 Certificate 治理 Dashboard。这些界面必须等待对应自主闭环协议和稳定读取模型。最终产品演示 GIF 仍需要从精确受审 revision 运行真实模型流程。
