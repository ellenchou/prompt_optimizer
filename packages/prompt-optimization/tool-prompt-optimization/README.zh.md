# @deepseek-ai/dsh-tool-prompt-optimization

[English](README.md) | 中文

[`ctx.promptOptimization`](../prompt-optimization/README.md) 的 Controller-aware 模型 Consumer。它注册一个系统提示词策略和六个工具：`prompt_optimization_observe`、`prompt_optimization_hypothesis`、`prompt_optimization_experiment`、`prompt_optimization_directive`、`prompt_optimization_request_gate` 与 `prompt_optimization_recover`。

每个工具都要求 Harness 工具管线提供调用 Agent。所有 schema 都不接受 Session id、Goal id、Lease id、Lease generation、executable、工作目录或 Artifact Store 路径。Service Provider 从 exact live Agent 和当前 Goal 派生权限。观测通过 `controller.status` 返回 `owned`、`unbound` 或 `held_by_other`，并在已绑定时返回 active generation。只有 `owned` 且 Goal 为 active 时，写入、Gate 请求与恢复才可执行；否则指引会要求模型请人类使用 `attach` 或 `transfer`。

`prompt_optimization_hypothesis` 校验调用方拥有的 hypothesis identity、正安全整数 revision、可重试幂等键、Study 内 evidence reference 和 rationale。`propose` 与 `revise` 要求 statement、证伪条件和目标 cluster；`retire` 拒绝这些字段。

`prompt_optimization_experiment` 每次只接受一个 `open_episode`、`materialize_candidate`、`screen_candidate`、`select_candidates`、`evaluate_candidate`、`select_finalist` 或 `evaluate_finalist` operation。Episode 会把一个 Hypothesis 绑定到 Candidate 数量上限。物化会校验有序父代与有界 Prompt 内容，然后返回 Candidate lineage、Episode ordinal、不可变 Prompt Artifact identity、一个已提交的 `candidates` 单位和 revision 转换。Screen 要求 `opt-train-screen-v1`，并可选接受 `evidence_grade: advisory | authoritative`；省略时请求 authoritative evidence。Advisory Screen evidence 可以被观测，但不能改变 Candidate lifecycle 或解锁 Top-K。Selection 要求 shortlisted Candidate 与 `selection-v1`；所有 authoritative opt_val run 完成后才能执行 Pareto finalist selection，随后由 authoritative `dev-v1` 独立决定 Gate eligibility。其他 operation 会拒绝 `evidence_grade`。Evaluation 结果返回持久化 Run、scope、attempt、进程内 Harness Job identity、全部已预留资源和冻结的非敏感 evaluator metadata。

`prompt_optimization_directive` 会在 Episode 未成功时记录且仅记录一个基于 evidence 的 continuation、hypothesis reframe、domain switch 或 exhaustion decision。来源 Hypothesis 的未完成工作会阻止该 decision。Episode 未成功结算后，在该工具记录 directive 前，来源 Hypothesis 不能重新打开 Episode，也不能被修订或淘汰；独立 Hypothesis 仍可执行。非终态 directive 会返回推荐的下一动作，但不会执行该动作。`mark_exhausted` 要求 target cluster 列表为空，并且只有 Kernel 证明最小完整漏斗无法获得剩余硬预算时才会成功；结果包含公开 exhaustion Certificate。

`prompt_optimization_request_gate` 是针对唯一 gate-ready finalist 的独立非并发安全工具。它只接受 Study、revision、幂等键、Candidate、Study 内聚合 evidence reference 与 rationale。配套 Gate policy 会在工具主体执行前询问人类，因此拒绝或审批通道不可用时不会预留 `gate_requests`、`protected_runs` 或 `model_calls`。Evaluator route、protected manifest、样本、期望输出、阈值、decision logic 与 promotion 写入由部署或 Kernel 管理，不能通过工具覆盖。

`prompt_optimization_recover` 是独立的非并发安全工具，只能处理观测中可恢复的 Evaluation Run。它不能选择 Candidate 或 profile，不能再次预留预算，也不能在已记录 Job 仍处于 active 状态时恢复。Screen、Selection、dev、protected Gate 或 recovery 启动后，指引要求模型在被阻塞时用 `job_output` 收集一次返回的 Job，然后在选择下一个研究动作前重新观测。CandidatePool 关闭、没有 Pareto finalist、dev finalist 被拒绝或 protected veto 后，Agent 在启动另一个研究分支前必须提交一个 directive。Autonomy policy 可以随后调度新的 Goal Round，但该工具绝不会在内部串联下一项 mutation。

## 模型体验

### Controller-aware Evaluation 与 Gate 指引

#### 模型看到的内容

插件 scope 内的每次请求都会要求模型在每次写入前先观测，只在拥有可执行权限时继续，每次只提交一个原子 Hypothesis、CandidatePool、Candidate、Evaluation、directive、Gate 或 recovery 动作，并在每个已提交或已结算事实后重新观测。指引会区分持久化 Evaluation Run 与进程内 Harness Job，区分 Selection evidence 与 protected Gate 权限，并告知模型 Gate 在私有执行前需要一次性人工批准。

#### Token 影响

插件激活时，每次请求产生少量固定输入开销。

#### KV Cache 影响

只要插件 scope 与指引文本不变，前缀就保持稳定。激活或 dispose 可能使从该提示词区段起的复用失效。

### 工具 schema

#### 模型看到的内容

生成的 [Prompt Optimization 工具 schema](../../../docs/tool-catalog.md#deepseek-aidsh-tool-prompt-optimization)。Observation schema version 11 包含聚合 Study 事实、checkpoint、Episode 与 Candidate identity、Screen Top-K 与 Pareto ranking、持久化 Screen、Selection、dev 与 protected 摘要、causal entry、finalist decision、directive、可选 promotion 与公开 Completion Certificate identity、硬预算计数、调用方相对的 Controller 状态，以及 `execute` 或 `suggest_only` 权限。Candidate Prompt 内容只作为物化操作的显式输入出现并保留在 Session Tool 历史中。Protected 结果只暴露 Run identity、公开执行 metadata、预算状态、pass 或 veto 原因、decision hash、promotion identity 与公开 Certificate hash；不会暴露 protected manifest identity、样本、期望输出、逐调用输出、指标、evidence、阈值或本地路径。

#### Token 影响

工具可见时，每次请求都会产生固定的 schema token 开销。Candidate 物化还会增加与有界 Prompt 文本长度相关的输入 token；观测开销随聚合簇、假设、Candidate、Evaluation、计数器与公开 reference 数量变化。

#### KV Cache 影响

只要工具定义与可见性不变，前缀就保持稳定。Tool call 与 result 仅追加在可复用请求前缀之后。

### 观测与动作结果

#### 模型看到的内容

格式化 JSON 包含盲化的聚合 Study 事实、一项已提交的 Hypothesis、CandidatePool、Candidate 或 directive 动作，或一个已启动的 Evaluation attempt。Screen、Selection 与 dev Job output 可以暴露聚合指标和普通 evidence reference。Protected Job output 与后续观测只暴露终态、pass 或 veto、稳定 reason code、decision hash、promotion 状态、预算结算、revision，以及 pass 后的公开 Certificate。成功的 `mark_exhausted` 结果与终态观测只暴露 reason code、不足的预算名称、审计 hash 与 Certificate identity，不暴露私有 requirement 数值。两类终态 Certificate 都会触发 `get_goal` 与 `update_goal complete` 指引；独立 completion policy 会重新验证该证明。

#### Token 影响

结果开销随当前聚合状态与动作 metadata 变化。结果会保留在 Session 历史中，直到其他已配置子系统将其压缩。

#### KV Cache 影响

仅追加；新结果位于可复用请求前缀之后，不会使现有 KV-cache 条目失效。

## 已知限制与暂缓事项

- **Gate 审批是一次性的**：每个 protected Gate 请求都会独立询问，不持久化可复用授权。
- **不存在可写产品 preset**：自主多轮执行已在开发示例中可用，但产品包装、默认值、生命周期支持与升级策略仍未决。
- **聚合数组不分页**：可信 Study 构建必须让版本 11 观测保持在 Provider 输出上限内。
- **确定性检查不保证研究质量**：它们保护权限、引用、范围、生命周期、预算、protected 数据隔离与 promotion 单调性，而不评价假设或 Prompt 质量。
