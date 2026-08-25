# Agent Note: Prompt Optimization Web 展示

Status: implemented

[English](2026-08-22-prompt-optimization-web-presentation.md) | 中文

## Problem

Prompt Optimization 开发切片会持久化 Controller 命令和模型 Tool 结果，但通用 transcript 难以直观看到 Study revision、Controller 状态、Hypothesis、Candidate lineage、Evaluation Run、Harness Job、预算结算、聚合证据和 protected 数据排除声明。在跨 Study 发现、protected evaluation、Gate、晋级和证书 API 完成前建设独立 Dashboard，会形成另一套不完整的产品模型，并可能让浏览器成为 Study 状态的另一个权威来源。

浏览器已经负责 Session 创建、Agent Preset 选择、命令投影、按 Tool 键控的行和通用 Job 展示。开发体验需要复用这些既有机制，同时不能把未完成的 Prompt Optimizer 发布为产品 Preset，也不能改变自主研究架构。

## Decision

`@deepseek-ai/dsh-client-ui-prompt-optimization` 是仅负责展示的 Web Client 插件。它为 `prompt_optimization_observe`、`prompt_optimization_hypothesis`、`prompt_optimization_experiment` 和 `prompt_optimization_recover` 注册键控视图，用紧凑、可展开的摘要替换通用行。它还注册一个 Conversation Definition，把 `/prompt-optimizer` 的 `command/run` 输入投影为位于通用命令结果行之前的右侧命令气泡。

该插件只读取从 Session 日志重建的不可变 Tool 调用／结果节点和命令 event。它不调用 `ctx.promptOptimization`、不读取 SQLite 或 Artifact 文件、不从 assistant 文本推断控制状态，也不保留第二份 Study 模型。严格解析器接受已知的持久化结果形式；格式异常的历史值会展示明确的无法识别状态，失败会保留持久化错误码与文本，模型生成文本始终作为惰性 React 内容处理。页面刷新会重建相同展示，而不会执行 Controller、Hypothesis、Candidate、Screen、Selection 或 recovery 动作。

Observation 行会展示 Candidate frontier identity 与 lineage、Screen 和 Selection Run 状态、冻结的公开 identity、聚合指标、opaque evidence reference、预算结算，以及 used/reserved/remaining 计数。Candidate 行会展示 identity、lineage、Artifact reference 与 hash、预算影响和 revision 转换，但不显示 Candidate Prompt 内容。Screen、Selection 与 recovery 行会关联持久化 Evaluation Run、Candidate、scope、profile、attempt、进程内 Harness Job、状态、相关 reservation、evaluator route 和 revision 转换。专属行不会增加 Selection 输入、期望输出、evaluator prompt、逐调用输出、worker 诊断或文件系统路径；共享 Tool 检查面板仍可显示 Session 日志保留的模型提交参数。

已发布 Web Bundle 把该插件作为无可见输出的 renderer 加载。没有匹配 Tool 或命令 event 的组合不会出现额外 UI。该能力不新增 Host Remote、API Proxy 方法、UI Slot 或 session format，因为既有 Tool 与命令记录以及领域自有的 `prompt-optimization/evaluation-job` event 已包含回放所需事实。

开发入口 `pnpm run demo:prompt-optimizer:web` 使用隔离 Harness home 启动已发布 Web 应用，并且只在该 home 中安装 `Prompt 自优化（实验）`。既有 Agent Preset 选择器允许在 Session 为空时选择，Session 开始后只读展示已选择的 Preset。由于 protected evaluation、晋级、完成与自主 continuation 协议尚未实现，overlay 会禁用 Goal Round Driver。普通产品 Preset 清单不包含这一实验组合。

真实 Web composition 测试使用实际的 Agent Preset Loader、命令注册表、Prompt Optimization Local Provider、Python Kernel、SQLite Store、Artifact Store、Session 日志和浏览器 Bundle。它验证 Preset 选择与锁定、Controller attach、Screen 与 Selection 专属行、私有 Selection 数据与 protected canary 排除，以及刷新后不重复修改的重建行为。组件测试单独固定 Observation v4 的 Evaluation 与多资源 reservation 展示，以及 Screen、Selection 和 recovery 的 Run/Job 摘要。

## Alternatives considered

**增加 Prompt Optimization Dashboard 和 Host 查询 API。** 不采用，因为当前领域缺少稳定的跨 Study 发现，以及完整的 Gate、晋级与证书读取模型。Dashboard 要么暴露不完整流程，要么要求自主闭环尚未使用的推测性 API。

**让浏览器直接调用 Prompt Optimization Service 或读取 SQLite。** 不采用，因为 Kernel 负责 Study 事实，人工命令负责 Controller 修改。浏览器写路径或存储读取路径会复制权威，绕过 exact-live-Agent 与 Goal 检查，并让页面刷新有可能修改研究状态。

**把 Prompt Optimization 表示为可变 Web 模式开关。** 不采用，因为能力集合属于 Agent Preset 组合，而不是展示状态。复用 Preset 选择可以保留唯一组合权威，以及已开始 Session 不能切换运行时能力的既有规则。

**把实验 Preset 发布到产品清单。** 不采用，因为 Screen 与非 protected Selection 证据不包含 protected evaluation、晋级、自主 continuation 或完成证书。产品入口会暗示一个实际并不存在的完整自主优化器。

**为每张卡片增加专用 Session Event。** 不采用，因为普通 Tool 与命令 event 已经持久化其展示事实。Evaluation Job event 用于持久化 Run 与进程的关联，而不是复制 Tool 展示 payload。

## Consequences

用户可以在新 Session 开始工作前选择实验 Prompt Optimization 组合，并在正常会话流中检查 Controller acquire、盲化观测、revision 转换、Hypothesis 与 Candidate 提交、Evaluation Run 与 Job 关联、聚合证据、预算 reservation 与 settlement、允许动作和 protected 数据排除声明。由于 Session 日志是唯一输入，页面刷新后展示仍然保留。

展示插件不增加模型 token、prompt section、Tool schema 或 KV-cache 变化，也不授予修改权限：`/prompt-optimizer` 仍是人工命令，研究写入仍是由 Kernel 校验的模型 Tool 调用，浏览器不会成为 Study Controller。

Web 体验仍然有意保持窄范围。它不提供 Study 发现页面、Candidate 对比工作区、直接 Job 控件、Gate 决策、晋级操作、完成证书视图或治理 Dashboard。这些界面必须等待对应自主闭环协议和稳定读取模型。最终产品演示 GIF 仍需要从精确受审 revision 运行真实模型流程。
