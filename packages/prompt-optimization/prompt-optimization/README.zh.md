# @deepseek-ai/dsh-prompt-optimization

[English](README.md) | 中文

人工授权 Workspace 数据集导入、盲化 Prompt Optimization Study 观测、人工控制的 Controller Lease 修改、原子 Hypothesis 与 CandidatePool 写入、异步 Screen、Selection 与独立 dev Evaluation、continuation directive、经批准的 protected Gate 请求，以及 Certificate 支持的 Goal 完成授权所使用的 Service Definition。`PromptOptimizationService` 暴露 `listDatasetSources(agent, request)`、`previewDatasetImport(agent, request)`、`commitDatasetImport(agent, request)`、`observe(agent, request)`、`commitControllerLease(agent, request)`、`commitHypothesis(agent, request)`、`commitExperiment(agent, request)`、`commitDirective(agent, request)`、`requestGate(agent, request)`、`recoverEvaluation(agent, request)` 和 `authorizeGoalCompletion(agent, request)`；每个方法都要求 exact live Harness Agent，使 Provider 能自行派生 Session 与当前 Goal identity，而不是从模型或命令参数接收这些字段。

数据集发现只返回有界的 Workspace 相对 `.jsonl` 名称、大小和短期 opaque handle。Preview 为 `opt_train`、`opt_val`、`dev` 与 `protected` 四个 split 各消费一个 handle，校验受支持记录与跨 split 重叠，冻结所选字节和可信 Study 模板，并且只返回计数、hash、问题、重叠摘要与最小预算估计。Commit 接受 preview identity、完整 source fingerprint 和可稳定重试的 idempotency key；成功后创建 revision 1、保存不可变私有 manifest Artifact，并返回脱敏的 `DatasetImportAction`。Opaque handle、source fingerprint、绝对路径、原始样本、期望输出和 protected 内容都不属于公开投影字段。

`ControllerLeaseRequest` 是带 revision fence 和可重试幂等键的 `acquire`、`transfer` 或 `release` 修改。`ControllerLeaseAction` 记录 Lease identity 与 generation、绑定的 Session 与 Goal、结果状态和精确的 Study revision 转换。Local Provider 会先把每个已接受 action 唯一记录为所属 Session 中的 `prompt-optimization/controller-change`，再发出 `prompt-optimization/controller-lease-committed`。

`HypothesisRequest` 是以 `propose`、`revise` 和 `retire` 为判别字段的联合类型。每个 operation 都要求 Study revision、可重试幂等键、调用方拥有的 `HypothesisId`、Study 内 evidence reference，以及非敏感 rationale。`propose` 与 `revise` 还要求 statement、拒绝条件和目标 cluster identity；`retire` 不接受这些替换字段。成功的 `HypothesisAction` 会记录授权该修改的 Controller Lease 和精确 revision 转换。

`ExperimentRequest` 允许 `open_episode`、`materialize_candidate`、`screen_candidate`、`select_candidates`、`evaluate_candidate`、`select_finalist` 和 `evaluate_finalist`。Episode 会把一个可修改 Hypothesis 绑定到 Candidate 数量上限。物化操作返回 Kernel 生成的 Candidate identity、Episode ordinal、lineage、不可变 Prompt Artifact identity、一个已提交的 `candidates` 预算单位、授权 Lease 和精确 revision 转换。`opt-train-screen-v1` 产生经验 Screen evidence；确定性 `select_candidates` 要么提交至少两个 Top-K survivor，要么以空 shortlist 关闭 Episode。`selection-v1` 只接受 shortlisted Candidate，并产生来自三至五次配对重复的 opt_val evidence。`select_finalist` 应用确定性 Pareto ranking，`dev-v1` 使用相同重复次数范围作出独立 eligibility decision，且只有该 decision 能产生 `gate_ready` Candidate。`EvaluationAction` 返回持久化 Run、scope、profile、attempt、全部已预留硬资源、进程内 Harness Job identity 和冻结 evaluator metadata，其中包括部署拥有的可选 temperature。

`ContinuationDirectiveRequest` 会为已结算且未成功的 Episode 记录且仅记录一个基于 evidence 的 `continue`、`reframe_hypothesis`、`switch_domain` 或 `mark_exhausted` decision。同一来源 Hypothesis 的未完成工作会阻止该 directive。未成功 Episode 结算后，在记录其 directive 前，来源 Hypothesis 不能重新打开 Episode，也不能被修订或淘汰；其他 Hypothesis 保持独立。非终态 directive 会标识推荐的下一 operation，但不会自动执行 Hypothesis、Episode、Candidate、Evaluation、Gate 或 promotion 写入。`mark_exhausted` 还要求其他 Episode 全部终态，并由 Kernel 证明最小合法完整漏斗无法获得剩余硬预算；同一 transaction 会把 Study 转为 `exhausted` 并签发 exhaustion Completion Certificate。

`GateRequest` 在相同的 revision、幂等、证据、rationale、Controller 与 Goal 规则下标识唯一的 `gate_ready` Candidate。`protected-v1` action 会执行三至五次配对重复，并暴露样本数、重复次数与冻结 evaluator route，但不会暴露 protected manifest identity、样本、期望输出、阈值、指标或 evidence。已完成的 protected `EvaluationSettlement` 只暴露 pass 或 veto、稳定 reason code、重复次数、decision hash、promotion 标志、预算与 revision 转换。Pass 会原子记录一个 `PromotionSummary` 与一份 promotion `CompletionCertificate`、把 Candidate 标记为 `promoted` 并将 Study 转为 `completed`；veto 会把 Candidate 标记为 `vetoed` 并让 Study 回到 `exploring`。Promotion Certificate 校验跟随 promotion 引用的 passing Gate，并保留更早的 veto decision 作为历史记录。独立 exhaustion Certificate 会绑定其 directive、来源 Episode 与 Hypothesis、确定性 reason code、不足的预算名称、Goal objective、预算审计与 Artifact 清单。

`EvaluationRecoveryRequest` 只为记录的进程内 Job 已消失的持久化非终态 Run 启动另一个 Harness Job attempt。恢复保留 Evaluation Run、冻结 identity、已完成的私有调用和原始预算 reservation，递增 attempt，并且不会重复已持久化的工作。Protected 工作在派发前失败时只提交已批准的 `gate_requests` 单位，并释放 `protected_runs` 与未消费模型调用；已绑定的 protected 工作失败时还会提交 `protected_runs` 单位，只释放未消费调用。

`Observation` schema version 11 包含目标、checkpoint Prompt Artifact identity、聚合指标、失败簇、脱敏假设、CandidatePool Episode 与 ranking、Candidate frontier、持久化 Evaluation 摘要、opt_val causal entry、dev finalist decision、continuation directive、可选 promotion 与 Completion Certificate、硬预算计数、调用方相对的 Controller 状态、动态派生的动作权限、opaque 公共 Artifact reference，以及显式的否定保护标志。普通评估只公开决策所需的聚合值，完整指标保存在 evidence Artifact 中。Protected 摘要省略聚合指标、evidence reference、manifest identity、样本、期望输出与逐调用输出，只暴露 lifecycle、聚合 pass/veto 原因、decision hash、promotion 状态和预算结算。

Invariant companion 会检查 revision、Lease generation、预算算术与 reservation 总量、盲化保护标志、Episode 与 CandidatePool 关系、Candidate lineage 与 Prompt identity、Evaluation/Candidate 关系、causal 与 finalist evidence、每个 Episode 最多一个 directive、确定性 exhaustion Certificate 一致性、Gate-ready 权限、protected decision 语义、原子 promotion identity、终态 settlement 字段，以及 Controller 与 Evaluation Job capability event 所需的唯一匹配 Session Event。

## 模型体验

### 盲化观测与修改服务

#### 模型看到的内容

模型不会直接看到任何内容。由 [`dsh-tool-prompt-optimization`](../tool-prompt-optimization/README.md) 等 Consumer 决定如何让已验证观测与动作进入模型上下文。

#### Token 影响

没有直接 token 开销。Consumer 负责其投影产生的 schema 和结果 token。

#### KV Cache 影响

不会直接导致失效。Consumer 负责请求前缀或仅追加历史的变化。

## 已知限制与暂缓事项

- **恢复需要显式触发**：只有进程内 Harness Job 已消失时才能恢复；当前切片不会自动扫描并重启丢失 Run。
- **Controller 所有权是人工操作的单写者机制**：不提供自动交接、过期或多 Controller 模式。
- **自然语言质量只接受结构校验**：确定性代码会检查有界、非平凡的文本与引用，但不会从语义上评价 Hypothesis 或 Candidate Prompt。
- **Observation schema version 11 与 action schema version 1 没有兼容层**：该 pre-release interface 通过协调替换演进。
