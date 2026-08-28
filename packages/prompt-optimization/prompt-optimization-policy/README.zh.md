# @deepseek-ai/dsh-prompt-optimization-policy

[English](README.md) | 中文

这个无状态 policy 会在模型调用 `update_goal complete` 前，要求 Prompt Optimization Provider 为当前准确 Session、Goal 和 Goal objective 重新验证唯一的 promotion 或 Kernel 证明的硬预算 exhaustion Completion Certificate。无关工具和非完成类 Goal 操作会通过 `next()` 继续执行。调用方 signal 已取消时也会继续委托，使 Tool Runtime 保留标准 `ABORTED_BEFORE_DISPATCH` 结果；调用方未取消而 Provider 返回 cancellation 时仍按授权失败关闭。

Certificate 与终态选择由确定性 Kernel 持有。该 policy 不能选择 Study、Candidate、directive、终态结果或 Certificate，也不会修改通用 Goal Service 或 agent loop。

## Model Experience

### Goal 完成 Policy

#### 模型看到的内容

Certificate 缺失、无效、有歧义、终态不匹配或属于旧 Goal objective 时，Policy 会在 Goal Tool 主体执行前返回稳定拒绝。有效的 promotion 或 exhaustion Certificate 会让普通 Goal Tool 和后续 waterfall policy 继续执行。

#### Token 影响

不会注册额外 Tool schema 或结果。拒绝时只会向既有 `update_goal` 结果增加一条有界 Policy 消息。

#### KV Cache 影响

只要挂载的 Policy 集合不变，就不会产生影响。授权发生在模型请求之后的 Tool 执行阶段。

## Known Limitations and Deferred Work

- Policy 只接受确定性 Kernel Certificate；Agent 声明、没有证明的 directive、promotion 记录或终态 Study 状态都不充分。
- 产品级 Prompt Optimizer preset 与 Bundle 包装独立于完成授权。
