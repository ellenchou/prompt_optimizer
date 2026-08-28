# @deepseek-ai/dsh-prompt-optimization-autonomy-policy

[English](README.md) | 中文

面向单个已配置 Prompt Optimization Study 的 Goal Round 准入策略。它会在每个自动 Round 前观察确定性 Kernel：允许 Agent 在当前可执行原子动作中自主选择；Controller 所有权尚未建立或 Evaluation Job 仍在运行时延后；其他所有者持有控制权或已记录 Gate 拒绝时阻塞，并要求人工介入。

该策略不会替 Agent 选择 Hypothesis、Candidate、Evaluation、continuation directive 或 Gate 结果。它只决定通用 Goal Round Driver 是否可以再次唤醒同一个 Agent。Prompt Optimization 提交和 Evaluation 结算事件会唤醒被延后的准入，因此策略不会轮询。

## 组合

```yaml
- id: goal-round-driver
  name: '@deepseek-ai/dsh-goal-round-driver'

- id: prompt-optimization-autonomy-policy
  name: '@deepseek-ai/dsh-prompt-optimization-autonomy-policy'
  config:
    studyId: segmentation-v1
```

## 模型体验

### 自主续轮

#### What the model sees

每次获准续行时，模型看到的是 `dsh-goal-round-driver` 提供的普通 `<goal_round>` 提示词。本包不增加模型可见的提示词段或工具 schema。终态的 promotion 或 exhaustion Certificate 会允许最后一个 Round，使模型能够重新读取 Goal 并请求完成。

#### Token effect

本包自身为零 token。获准 Round 的 token 成本由 `dsh-goal-round-driver` 说明；延后准入不会产生模型请求。

#### KV Cache effect

没有直接影响。新准入的 Goal Round 由现有驱动器追加，并保持其正常缓存行为。

## 已知限制与暂缓事项

- 每个策略实例只控制一个已配置 Study。
- protected Gate 被拒绝后，只会阻塞当前精确 Goal revision 的自动重试。显式编辑或恢复 Goal 会产生新 revision，并允许新的人工治理尝试。
