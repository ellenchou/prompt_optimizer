# dsh-prompt-optimization-evaluator

[English](README.md) | 中文

`@deepseek-ai/dsh-prompt-optimization-evaluator` 定义 Host 级 `ctx.promptOptimizationEvaluators` 注册表，使确定性 Kernel Provider 可以选择和执行不同 Prompt Optimization evaluator backend，而不与单一模型传输实现耦合。

Backend 声明稳定 id、`advisory` 或 `authoritative` 证据等级、`online` 或 `batch` 执行模式、取消与恢复能力，以及不访问网络的本地可用性检查。准备阶段会冻结有界且不含秘密的执行身份。恢复时按已冻结的 backend id 执行，不重新进行部署选择。

选择结果与注册顺序无关。显式配置的 backend 必须存在、证据等级匹配且可用；未配置时，对应等级必须恰好只有一个可用 backend。重复、缺失、不可用、歧义、元数据不匹配和无效结果均使用稳定 Prompt Optimization 错误码失败。

## 模型体验

无，因为 registry 不增加工具、Prompt 文本或模型请求内容；这些影响由 evaluator Provider 与 Consumer 负责。

#### KV Cache 影响

无。

## 已知限制与延后工作

- **Registry 不会在 backend 之间自动 failover**：显式或无歧义解析选中的 backend 不可用时会失败；部署必须恢复该 backend，或为新的 Run 修改路由，而 recovery 仍绑定原 backend。
