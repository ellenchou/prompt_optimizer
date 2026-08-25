# @deepseek-ai/dsh-client-ui-prompt-optimization

[English](README.md) | 中文

Prompt Optimization 开发切片的 Web 展示插件。浏览器插件为 `prompt_optimization_observe`、`prompt_optimization_hypothesis`、`prompt_optimization_experiment` 和 `prompt_optimization_recover` 提供紧凑、可展开的专属行，并把持久化的 `/prompt-optimizer` 命令输入投影为位于通用命令结果之前的右侧气泡。

该包只是展示 Consumer。它读取已经从 Session 日志重建的不可变 Tool 调用／结果节点和 `command/run` 事件，不调用 Prompt Optimization Service，不读取 SQLite 或 Artifact 文件，不从 Assistant 文本推断权限，也不维护第二份 Study Store。因此页面刷新只会重建相同的观测、修改、Evaluation 与 Job 行，不会重复执行动作。

观测行会展示 checkpoint 与 Candidate identity、持久化 Screen 与 Selection 状态、聚合指标、evidence reference、每个 Run 的预算结算，以及 used/reserved/remaining 计数。Candidate 动作行会展示已提交 identity、lineage、Artifact 元数据、剩余预算和 revision 转换，但不显示 Candidate Prompt 原文。Screen、Selection 与 recovery 行会展示持久化 Evaluation Run、scope、profile、attempt、进程内 Harness Job、状态、全部已预留资源和 revision 转换。Selection 行还只展示冻结的 checkpoint、manifest、样本数、重复次数和 evaluator identity。它们不会增加可信 Selection 输入、期望分段、逐调用输出、评估 prompt、worker 日志、protected 数据或文件系统路径；共享 Tool 检查面板仍可显示 Session 日志保留的模型提交参数。

格式异常的历史值会降级为明确的“无法识别结果”状态，失败会展示持久化错误信息，所有值都通过 React 文本节点而不是 HTML 渲染。Web Bundle 默认加载该插件作为无可见输出的 renderer。没有 Prompt Optimization Tool 或命令事件的部署不会出现额外界面。开发专用 Prompt Optimizer Web Demo 提供配套 Agent Preset；该包不会把该 Preset 发布为产品默认能力。

## Model Experience

无，因为该包只根据持久化事件渲染浏览器 UI，不增加 system prompt、Tool schema、消息或任何模型请求输入。

#### KV Cache effect

无。展示和刷新恢复不会修改模型可见的 Session 历史。

## Known Limitations and Deferred Work

- **没有 Study Dashboard** —— 当前只在既有会话流中展示事件；Study 发现、Candidate 对比、实时 Job 控制、Gate 决策和晋级需要先形成稳定 Host API，之后才能建设页面级界面。
- **没有浏览器写操作** —— Controller 变更仍由人工 Slash Command 提交，研究写入仍由模型工具提交；UI 不直接修改 Prompt Optimization 状态。
