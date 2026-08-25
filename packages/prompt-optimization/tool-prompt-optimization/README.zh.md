# @deepseek-ai/dsh-tool-prompt-optimization

[English](README.md) | 中文

[`ctx.promptOptimization`](../prompt-optimization/README.md) 的 Controller-aware 模型 Consumer。它注册一个系统提示词策略和四个工具：`prompt_optimization_observe`、`prompt_optimization_hypothesis`、`prompt_optimization_experiment` 与 `prompt_optimization_recover`。

每个工具都要求 Harness 工具管线提供调用 Agent。所有 schema 都不接受 Session id、Goal id、Lease id、Lease generation、executable、工作目录或 Artifact Store 路径。Service Provider 从 exact live Agent 和当前 Goal 派生权限。观测通过 `controller.status` 返回 `owned`、`unbound` 或 `held_by_other`，并在已绑定时返回 active generation。只有 `owned` 且 Goal 为 active 时，写入与恢复才可执行；否则指引会要求模型请人类使用 `attach` 或 `transfer`。

`prompt_optimization_hypothesis` 校验调用方拥有的 hypothesis identity、正安全整数 revision、可重试幂等键、Study 内 evidence reference 和 rationale。`propose` 与 `revise` 要求 statement、证伪条件和目标 cluster；`retire` 拒绝这些字段。

`prompt_optimization_experiment` 每次只接受一个 `materialize_candidate`、`screen_candidate` 或 `evaluate_candidate` operation。物化会校验 Hypothesis、有序父代、10 到 131072 UTF-8 字节的 Prompt 内容、证据和理由，然后返回 Candidate lineage、不可变 Prompt Artifact identity、一个已提交的 `candidates` 单位和 revision 转换。Screen 会校验已物化 Candidate 与 `static-v1`；Selection 会校验已经成功通过 Screen 的 Candidate 与 `selection-v1`。Evaluation 结果返回持久化 Run、scope、attempt、进程内 Harness Job identity、全部已预留资源，以及 Selection 使用的冻结 checkpoint、manifest 和 evaluator identity。

`prompt_optimization_recover` 是独立的非并发安全工具，只能处理观测中可恢复的 Evaluation Run。它不能选择 Candidate 或 profile，不能再次预留预算，也不能在已记录 Job 仍存活时恢复。Screen、Selection 或 recovery 启动后，指引要求模型在被阻塞时用 `job_output` 收集一次返回的 Job，然后在选择下一个研究动作前重新观测。

## 模型体验

### Controller-aware Evaluation 指引

#### 模型看到的内容

插件 scope 内的每次请求都会要求模型在每次写入前先观测，只在拥有可执行权限时继续，每次只提交一个原子 Hypothesis、Candidate、Screen、Selection 或 recovery 动作，并在每个已提交或已结算事实后重新观测。指引会区分持久化 Evaluation Run 与进程内 Harness Job，并明确 `static-v1` 是结构证据，`selection-v1` 是非 protected 的配对质量比较，两者都不授权晋级。

#### Token 影响

插件激活时，每次请求产生少量固定输入开销。

#### KV Cache 影响

只要插件 scope 与指引文本不变，前缀就保持稳定。激活或 dispose 可能使从该提示词区段起的复用失效。

### 工具 schema

#### 模型看到的内容

生成的 [Prompt Optimization 工具 schema](../../../docs/tool-catalog.md#deepseek-aidsh-tool-prompt-optimization)。Observation schema version 5 包含聚合 Study 事实、checkpoint 与 Candidate identity、持久化 Screen 与 Selection 摘要、硬预算 used/reserved/remaining 计数、调用方相对的 Controller 状态，以及 `execute` 或 `suggest_only` 权限。Candidate Prompt 内容只作为物化操作的显式输入出现并保留在 Session Tool 历史中。Selection 结果暴露冻结 hash、evaluator identity、预算 reservation 与聚合指标，但绝不暴露可信输入、期望输出、逐调用输出或评估 prompt。

#### Token 影响

工具可见时，每次请求都会产生固定的 schema token 开销。Candidate 物化还会增加与有界 Prompt 文本长度相关的输入 token；观测开销随聚合簇、假设、Candidate、Evaluation、计数器与 reference 数量变化。

#### KV Cache 影响

只要工具定义与可见性不变，前缀就保持稳定。Tool call 与 result 仅追加在可复用请求前缀之后。

### 观测与动作结果

#### 模型看到的内容

格式化 JSON 包含盲化的聚合 Study 事实、一项已提交的假设或 Candidate 动作，或一个已启动的 Evaluation attempt。Job output 与后续观测只暴露终态、聚合指标、稳定 reason code、预算结算和 opaque evidence reference。

#### Token 影响

结果开销随当前聚合状态与动作元数据变化。结果会保留在 Session 历史中，直到其他已配置子系统将其压缩。

#### KV Cache 影响

仅追加；新结果位于可复用请求前缀之后，不会使现有 KV-cache 条目失效。

## 已知限制与暂缓事项

- **Selection 不是晋级 Gate**：`selection-v1` 评估可信非 protected 样本；protected evaluation、Gate、晋级和完成仍然缺失。
- **不存在可写产品 preset**：在自主闭环与剩余确定性治理能力完成前，工具只保留在开发示例中。
- **聚合数组不分页**：可信 Study 构建必须让版本 5 观测保持在 Provider 输出上限内。
- **确定性检查不保证研究质量**：它们保护权限、引用、范围、生命周期、预算和数据暴露，而不评价假设或 Prompt 质量。
