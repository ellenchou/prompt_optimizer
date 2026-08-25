# @deepseek-ai/dsh-command-prompt-optimization

[English](README.md) | 中文

面向用户的 `/prompt-optimizer` 命令，用于控制 [`ctx.promptOptimization`](../prompt-optimization/README.md) 持久化的 Controller Lease。该命令只允许 exact live top-level Agent 使用，并且不会启动模型轮次。

## 命令约定

| 输入 | 结果 |
|---|---|
| `/prompt-optimizer status <study-id>` | 读取最新 Study revision 和调用方相对的 Controller 状态。 |
| `/prompt-optimizer attach <study-id>` | 将未绑定的 Study 绑定到当前 Session 和 Goal。 |
| `/prompt-optimizer transfer <study-id>` | 显式替换当前 Controller，使当前 Session 和 Goal 获得所有权。 |
| `/prompt-optimizer release <study-id>` | 释放当前 Session 和 Goal 拥有的 Lease。 |

每次变更先读取当前 revision，再以命令执行 id 作为可重试幂等键，提交一次带 revision fence 的操作。若 Study 同时发生其他变更，命令会失败，不会隐式重试。服务从 exact live Agent 派生 Session 和 Goal identity；命令输入不能提供这些 identity，也不能提供 Lease id 或 Lease generation。

预期内的 Prompt Optimization 拒绝会作为直接命令错误返回。未知实现错误仍会使命令分发失败。Controller 变更由 Python/SQLite Kernel 持久化；Local Provider 在确认成功前把 `prompt-optimization/controller-change` 追加到所属 Session。

## 组合

挂载命令注册表、Agent 注册表、Prompt Optimization Service Provider 和本插件。该包用于交互式 Harness 组合；仅模型或仅自动化的部署可以省略它。

## 模型体验

### 人工 Controller Lease 命令

#### 模型看到的内容

命令输入和直接结果不会进入模型历史。后续 `prompt_optimization_observe` 调用只暴露调用方相对的 Controller 状态和 generation。

#### Token 影响

该命令不增加模型 token。

#### KV Cache 影响

该命令不改变模型请求前缀或历史。

## 已知限制与暂缓事项

- **没有确认流程**：transfer 是显式操作，但通用命令注册表没有模态确认原语，因此会立即执行。
- **没有 Web 管理面板**：本包提供可移植的文本命令。Prompt Optimization Web 展示会渲染持久化命令与 Tool 证据，但不提供 Controller 控件或直接修改路径。
