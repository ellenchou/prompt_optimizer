# @deepseek-ai/dsh-client-ui-prompt-optimization

[English](README.md) | 中文

Prompt Optimization 开发切片的 Web 控制与展示插件。浏览器插件增加人工操作的四 split Workspace 数据集导入 Dock，为 `prompt_optimization_observe`、`prompt_optimization_hypothesis`、`prompt_optimization_experiment`、`prompt_optimization_directive`、`prompt_optimization_request_gate` 和 `prompt_optimization_recover` 提供紧凑、可展开的专属行，并把持久化数据集导入与 `/prompt-optimizer` 命令运行投影到会话中。

数据集导入只会在 Session 选择的 Agent Preset 为 `prompt-optimizer` 且该 Session 属于 Workspace 时显示。用户通过共享 `@` 候选菜单为 `opt_train`、`opt_val`、`dev` 与 `protected` 各指定一个 Workspace `.jsonl` 文件，输入新的 Study id，检查计数、问题、重叠、内容 hash 与最小预算估计，然后一次性提交。发现阶段的 opaque source handle 只保留在 Session-local controller 中。Preview 与 commit 使用准确 Session 和 Workspace identity 调用 Host `promptOptimization` Remote；提交成功后追加 `prompt-optimization/datasets-imported`、锁定 Dock，并允许刷新时重建脱敏导入行而不重复修改。

该包的其余行为只负责展示。它读取已经从 Session 日志重建的不可变 Tool 调用／结果节点、`command/run` 和数据集导入 event，不读取 SQLite 或 Artifact 文件，不从 Assistant 文本推断权限，也不维护第二份 Study Store。因此页面刷新只会重建相同的导入、观测、修改、Evaluation、Gate、promotion 与 Job 行，不会重复执行动作。

观测行会展示 CandidatePool Episode 状态、Screen Top-K 与 Pareto ranking、Candidate identity 与 ordinal、持久化 Screen、Selection、dev 与 protected 状态、决策所需聚合指标、opt_val causal outcome、dev eligibility 与 adaptive Gate band、continuation directive、protected pass/veto 原因与 decision hash、已晋级 Candidate identity、公开 promotion 或 exhaustion Completion Certificate hash、exhaustion reason code、不足预算名称、每个 Run 的预算结算，以及 used/reserved/remaining 计数。Candidate 动作行会展示已提交 identity、lineage、Artifact metadata、剩余预算和 revision 转换，但不显示 Candidate Prompt 原文。Screen、Selection、dev、Gate 与 recovery 行会展示持久化 Evaluation Run、scope、profile、attempt、进程内 Harness Job、状态、已预留资源和 revision 转换。Directive 行会展示所选策略、目标 cluster、evidence 数量、推荐的下一动作、revision 转换，以及不含私有 requirement 数值的公开 exhaustion Certificate；Gate 启动行和 protected recovery 行会展示样本数、重复次数与 evaluator route，后续 Observation 行会展示公开 decision 字段。

浏览器不会渲染数据集 source handle、source fingerprint、绝对路径、导入原始记录、可信 Selection 或 protected 输入、期望分段、逐调用输出、evaluator prompt、protected 指标或 evidence，也不会渲染 worker 日志。数据集候选标签只包含 Workspace 相对路径和字节数；已提交导入行只包含 Study、revision、Workspace、split count 与 action identity。共享 Tool 检查面板仍可显示 Session 日志保留的模型提交参数，但 Gate 工具不包含 protected 数据、阈值、evaluator 或直接 promotion 参数。

格式异常的历史值会降级为明确的“无法识别结果”状态，失败会展示持久化错误信息，所有值都通过 React 文本节点而不是 HTML 渲染。Web Bundle 默认加载该插件作为无可见输出的 renderer。没有 Prompt Optimization Tool 或命令事件的部署不会出现额外界面。开发专用 Prompt Optimizer Web Demo 提供配套 Agent Preset；该包不会把该 Preset 发布为产品默认能力。

## Model Experience

无，因为数据集导入是人工控制，其持久化 event 只用于展示；该包不增加 system prompt、Tool schema、消息或任何模型请求输入。

#### KV Cache effect

无。展示和刷新恢复不会修改模型可见的 Session 历史。

## Known Limitations and Deferred Work

- **没有 Study Dashboard**：当前只在既有会话流中展示事件；跨 Study 发现、Candidate 对比和页面级 Certificate 治理需要先形成稳定 Host API，之后才能建设专用界面。
- **浏览器只负责创建 Study**：数据集导入可以从四个 Workspace 文件创建新 Study。Controller 变更仍由人工 Slash Command 提交，Gate 审批复用既有 approval UI，研究写入仍由模型工具提交。
