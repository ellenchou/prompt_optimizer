# @deepseek-ai/dsh-prompt-optimization-gate-policy

[English](README.md) | 中文

这个无状态 policy 要求每次 `prompt_optimization_request_gate` 调用都获得一次性人工批准。它监听 `tools/pre-execute`，只对 protected Gate 工具返回 `ask`，并通过 `next()` 放行所有无关调用。Tool Runtime 会在工具主体执行前通过已安装的 approval service 解析请求，因此拒绝、取消或审批通道不可用都不会让 Kernel 预留 `gate_requests`、`protected_runs` 或 `model_calls`。

该 policy 不检查或改写 Gate 参数，也不执行评估或晋级；这些职责仍由 Prompt Optimization 工具、Provider 与确定性 Kernel 持有。

## Model Experience

### Gate 审批拒绝

#### What the model sees

审批被拒绝或不可用时，Tool Runtime 返回带有 `isError: true` 的常规审批拒绝工具结果。批准后会产生 Gate 工具的常规输出；本 package 不增加 prompt section 或 tool schema。

#### Token effect

Gate 调用前为零 token。拒绝结果会作为该调用的普通工具结果保留。

#### KV Cache effect

Gate 调用被拒绝时采用 append-only；结果位于可复用请求前缀之后。

## Known Limitations and Deferred Work

- **仅支持一次性批准** — 本 package 有意不持久化可复用的 Gate 授权；每次 protected Gate 请求都独立询问。
