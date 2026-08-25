# @deepseek-ai/dsh-prompt-optimization

[English](README.md) | 中文

盲化 Prompt Optimization Study 观测、人工控制的 Controller Lease 修改、原子 Hypothesis 与 Candidate 写入，以及异步 Screen 与 Selection Evaluation 的 Service Definition。`PromptOptimizationService` 暴露 `observe(agent, request)`、`commitControllerLease(agent, request)`、`commitHypothesis(agent, request)`、`commitExperiment(agent, request)` 和 `recoverEvaluation(agent, request)`；每个方法都要求 exact live Harness Agent，使 Provider 能自行派生 Session 与当前 Goal identity，而不是从模型或命令参数接收这些字段。

`ControllerLeaseRequest` 是带 revision fence 和可重试幂等键的 `acquire`、`transfer` 或 `release` 修改。`ControllerLeaseAction` 记录 Lease identity 与 generation、绑定的 Session 与 Goal、结果状态和精确的 Study revision 转换。Local Provider 会先把每个已接受 action 唯一记录为所属 Session 中的 `prompt-optimization/controller-change`，再发出 `prompt-optimization/controller-lease-committed`。

`HypothesisRequest` 是以 `propose`、`revise` 和 `retire` 为判别字段的联合类型。每个 operation 都要求 Study revision、可重试幂等键、调用方拥有的 `HypothesisId`、Study 内 evidence reference，以及非敏感 rationale。`propose` 与 `revise` 还要求 statement、拒绝条件和目标 cluster identity；`retire` 不接受这些替换字段。成功的 `HypothesisAction` 会记录授权该修改的 Controller Lease 和精确 revision 转换。

`ExperimentRequest` 允许 `materialize_candidate`、`screen_candidate` 和 `evaluate_candidate`。物化操作标识一个可修改 Hypothesis、有序的 Study 内父 Candidate、有界 Candidate Prompt 内容、evidence reference、rationale、revision fence 和幂等键；其 `CandidateAction` 返回 Kernel 生成的 Candidate identity、lineage、不可变 Prompt Artifact identity、一个已提交的 `candidates` 预算单位、授权 Lease 和精确 revision 转换。Screen 请求标识一个已物化 Candidate 与 `static-v1`；Selection 请求标识一个已成功通过 Screen 的 Candidate 与 `selection-v1`。`EvaluationAction` 返回持久化 Run、scope、profile、attempt、全部已预留硬资源、进程内 Harness Job identity，以及 Selection 使用的冻结 checkpoint、manifest 和 evaluator identity。

`EvaluationRecoveryRequest` 只为记录的进程内 Job 已消失的持久化非终态 Run 启动另一个 Harness Job attempt。恢复保留原 Evaluation Run 和全部预算预留，递增 attempt，不会重复实验或再次预留预算。`EvaluationSettlement` 会在 Harness Job 进入终态前记录 completed、killed 或 failed 事实；成功时提交全部预留与聚合证据；取消或失败时保留已经按调用提交的用量，只释放未消费余额。

`Observation` schema version 5 包含目标、当前 checkpoint Prompt Artifact identity、聚合指标、失败簇、脱敏假设、Candidate frontier、持久化 Evaluation 摘要、硬预算 `used` 与 `reserved` 计数、调用方相对的 Controller 状态、动态派生的动作权限、opaque Artifact reference，以及显式的否定保护标志。Evaluation 摘要只暴露 Run 与 Candidate identity、scope、profile、适用时的可信 Selection manifest hash、状态、attempt、聚合指标或稳定失败原因、evidence reference 和全部预算状态；不暴露 Candidate Prompt 原文、Selection 或 protected 原始样本、逐调用输出、评估 prompt、worker 诊断或文件系统位置。

Invariant companion 会检查 revision、Lease generation、预算算术与 reservation 总量、盲化保护标志、operation/status 一致性、Candidate lineage 与 Prompt identity、Evaluation/Candidate 关系、终态 settlement 字段、依赖所有权的执行权限，以及 Controller 与 Evaluation Job capability event 所需的唯一匹配 Session Event。

## 模型体验

### 盲化观测与修改服务

#### 模型看到的内容

模型不会直接看到任何内容。由 [`dsh-tool-prompt-optimization`](../tool-prompt-optimization/README.md) 等 Consumer 决定如何让已验证观测与动作进入模型上下文。

#### Token 影响

没有直接 token 开销。Consumer 负责其投影产生的 schema 和结果 token。

#### KV Cache 影响

不会直接导致失效。Consumer 负责请求前缀或仅追加历史的变化。

## 已知限制与暂缓事项

- **评估止于 protected 数据之前**：`static-v1` 检查 Prompt 结构，`selection-v1` 在可信非 protected 样本上比较 checkpoint 与 Candidate；两者都不授权晋级。
- **Protected evaluation 仍未实现**：当前没有 Gate、晋级、finalist 选择或完成证书。
- **恢复需要显式触发**：只有进程内 Harness Job 已消失时才能恢复；当前切片不会自动扫描并重启丢失 Run。
- **Controller 所有权是人工操作的单写者机制**：不提供自动交接、过期或多 Controller 模式。
- **自然语言质量只接受结构校验**：确定性代码会检查有界、非平凡的文本与引用，但不会从语义上评价 Hypothesis 或 Candidate Prompt。
- **Observation schema version 5 与 action schema version 1 没有兼容层**：该 pre-release interface 通过协调替换演进。
