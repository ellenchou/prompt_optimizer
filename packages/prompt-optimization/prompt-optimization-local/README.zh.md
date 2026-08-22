# @deepseek-ai/dsh-prompt-optimization-local

[English](README.md) | 中文

[`ctx.promptOptimization`](../prompt-optimization/README.md) 的本地 Service Provider。它通过 `ctx.subprocess` 调用本仓库自有的 Python 模块，使用严格 Zod schema 校验完整的带版本 JSON 响应，将 wire 字段转换为 Service Definition 类型，并且只在验证成功后发出观测或假设动作事件。

部署配置拥有 `pythonExecutable`、`kernelRoot`、`databasePath` 和可选 `seedFile`；模型工具参数不能选择其中任何一项。服务初始化会执行协议健康检查，并且可以幂等 bootstrap 一个受信任 seed。每次调用都有超时、受限的 stdout/stderr 收集、取消传播和进程树清理。

`commitHypothesis()` 会将判别联合请求映射为封闭的 Python RPC 字段，为 `retire` 省略替换字段，并且只接受具有合法 operation/status 组合、`action_id` 以及单步 `previous_revision` 到 `new_revision` 转换的完整动作记录。已知 Kernel 失败保留稳定错误码和对模型安全的详情；未知失败、畸形响应、进程诊断和本地路径不会跨越 capability 边界。

## 模型体验

### 本地观测与提交 Provider

#### 模型看到的内容

模型不会直接看到任何内容。Provider 向 Consumer 返回严格的 `Observation` 或 `HypothesisAction`；它自身不注册提示词或工具 schema。

#### Token 影响

没有直接 token 开销。面向模型的 Consumer 负责结果渲染和保留。

#### KV Cache 影响

不会直接导致失效。Provider 健康检查、bootstrap、SQLite 访问和子进程生命周期都对模型隐藏。

## 已知限制与暂缓事项

- **传输层每次 RPC 都会创建一个本地进程**：以后可以用常驻 worker 降低延迟，但必须保留取消、输出限制和失败关闭验证。
- **SQLite schema 版本 2 不迁移版本 1**：该 pre-release Provider 会拒绝旧数据库，并要求通过可信 seed 重新 bootstrap。
- **实验执行与 Candidate 缺失**：Provider 只读取 Study 并提交账本动作。
- **Provider 需要兼容的 Python 3.11+ runtime**：远程及打包 runtime Service Provider 延后实现。
