# Agent Note: 原子 Selection Evaluation 与私有调用 checkpoint

Status: implemented

[English](2026-08-24-atomic-selection-evaluation.md) | 中文

## Problem

成功的 opt_train Screen 会提供低成本准入 evidence。自主 Prompt Optimization 还需要在同一组可信 opt_val 样本上比较每个 shortlisted Candidate 与当前 checkpoint，从而获得置信度更高的非 protected 质量证据。让 Agent 读取这些样本或 evaluator 输出会破坏盲化研究，而在预留全部消耗资源前派发模型调用可能让 Study 超额使用预算。如果部分调用完成后进程崩溃，已有持久结果不应导致整个 Evaluation 被重复计费或执行。

## Decision

Python Kernel 负责 Selection 数据集 identity、私有样本、Evaluation identity、调用 checkpoint、确定性评分和预算事实。SQLite schema version 16 为每个 Study 保存一个可信非 protected Selection manifest、其中的有序样本、持久化 Evaluation Run 的 Selection 字段、私有 `evaluation_call_results` 和按资源区分的 `budget_reservations`，并保留 protected Gate 记录。Bootstrap 会把 checkpoint Prompt 与 canonical manifest 写入私有内容寻址 Artifact Store，并拒绝 hash 或 metadata 不一致。

`evaluate_candidate` 只接受封闭的 `selection-v1` profile。Kernel 会在一个 `BEGIN IMMEDIATE` transaction 中校验 exact Controller Session 与 active Goal、revision、幂等、Study 内 Candidate 与 evidence、`episode.status = selection`、`candidate.status = shortlisted`、已完成且通过的 Screen、不存在已有 Selection Run、Artifact 完整性、唯一可信 opt_val manifest 和充足硬预算。它会冻结 checkpoint 与 Candidate Prompt reference、manifest identity、evaluator provider 与 model、样本数和重复次数；创建一个持久 Run 与首个 attempt；预留一个 `episodes` 单位、`2 × repeat_count` 个 `model_calls` 以及 `2 × sample_count × repeat_count` 个 `selection_samples`；把 Study 转为 `job_running`；并在派发前递增 revision。

Local Provider 从 exact live Agent 配置派生 evaluator provider、model、输出 token 上限与可选 reasoning effort，并将其作为可信运行时事实传给 preparation。它启动既有 `prompt-optimization-evaluation` Harness Job，在执行前绑定进程内 Job ID，并发出与 Screen 共用的 Run-to-Job Session Event。Selection 执行通过专用的 2 MiB 私有 Kernel RPC 取得一份共享请求和仅包含缺失项的确定性调用坐标，在派发前校验冻结 identity 与完整调用计划，通过 `ctx.llm` 在每次重复中分别执行一次 baseline 与 Candidate 调用，拒绝 reasoning、工具调用、空响应和超过 131072 UTF-8 字节的输出，并根据准确输出 hash 验证每个持久化确认。恢复过程中不能改变 evaluator 配置。

已完成 evaluator 输出只保存在 SQLite 私有表中。每个调用具有由 Evaluation Run、arm 与 repeat index 派生的确定性 identity；完全相同的重试不会增加记录，而同一 identity 下的不同输出会失败关闭。Recovery 会保留 Run、冻结输入、reservation 与已完成调用，递增 attempt，并且只请求缺失调用。它不会创建另一个 Selection Run，也不会再次预留资源。

所有调用持久化后，Kernel 解析结构化 segment 列表，并为 checkpoint 与 Candidate arm 计算确定性逐样本 boundary precision、recall、F1、exact match、hard validity 和 combined score。它要求同时存在 target 与 guard 覆盖，把 K 次重复的 mean、sample standard deviation、SEM、confidence bound、regression count、调用数和样本数聚合到一个内容寻址 `evaluation_evidence` Artifact，只把 `shortlisted` 改为 `evaluated`，并派生一条仅来自 opt_val 的 Causal Ledger entry。Completed settlement 会根据 Kernel 拥有的输入重新计算 canonical Screen 或 Selection evidence，并拒绝调用方提供的 metrics 或 Artifact 声明。在发出终态事件前，Local Provider 会把确定性 settlement identity、revision 转换、资源总量与剩余余额，以及 completed metrics 和 evidence 绑定到 prepared action 与 canonical worker 结果。每个首次持久化的 Selection 调用会原子提交对应的 `model_calls` 与 `selection_samples` 用量。成功 settlement 提交剩余 episode reservation；取消、超时或 worker 失败会保留已完成调用的扣减，只释放未消费单位；admission 或绑定失败会释放全部 reservation。

在 Observation schema version 11、Tool result、Job output、Session Event 与 Web renderer 中，Selection 字段集合仅限持久 Run 与 Candidate identity、scope 与 profile、适用的冻结 hash 与 evaluator 配置、计数、reservation 状态、聚合指标、稳定 reason code 和 opaque evidence reference。每次 Selection 派发前，Provider 都会追加 `prompt-optimization/evaluation-llm-request`，其中只包含 Artifact reference、确定性调用坐标、请求 template identity、冻结 evaluator 设置和 system/user Prompt hash，使模型请求可以重建而无需记录原始私有输入。Selection 输入、期望 segment、evaluator Prompt 原文和逐调用输出绝不会进入 Session 或 Web DOM。Store 在返回公开 Observation 前，会使用私有 Selection 输入与输出以及 protected canary 扫描该值。

Agent 仍是唯一战略路由器。它只在观测到可执行动作后逐个选择 `evaluate_candidate`，接收一个异步 Job，在受阻时收集一次该 Job，并在 settlement 后重新观测 Study。所有 shortlisted Candidate 结算后，Agent 会分别请求确定性 Pareto selection，再按 [Evidence-grade Candidate 漏斗与 continuation](2026-08-25-evidence-grade-candidate-funnel-and-continuation.md)运行独立 dev validation。Selection 不会自动运行 dev、protected evaluation 或 promotion，也不会完成 Goal 或开始下一轮优化。

## Verification

Python 测试覆盖可信 manifest 规范化、Artifact 完整性、portable read 的 root 与 shard 校验、Windows reparse 集成、Screen 前置条件与重复拒绝、target/guard 覆盖、精确 reservation 算术、伪造或不完整成功结算拒绝、逐调用预算提交、有界共享 work、确定性聚合，以及只返回缺失调用的 recovery。Local Provider 测试覆盖冻结 evaluator 设置、派发前异常 work 拒绝、配对 LLM 调用、请求重建 event、UTF-8 输出上限、非文本拒绝、确认 hash、settlement 顺序、部分失败记账、Job admission rollback、active Job 拒绝、同进程终态 recovery 和重启 recovery。Service 与 Tool 测试覆盖封闭请求联合类型、schema version 11 Observation 解析、Selection invariant、稳定错误、仅聚合 typed JSON 和模型指引。

无密钥示例与 snapshot 通过组装后的 Loader 路径执行完整 evidence-grade 漏斗，直到 Study revision 22。Selection 专属断言覆盖两个 shortlisted Candidate、每个 Candidate 的 K=3 配对评估、12 次私有模型调用、24 次已计费样本 arm 评估、确定性聚合统计与 Causal Ledger entry，以及 Session 输出中不存在可信 opt_val 输入、期望 segment、evaluator 输出和 protected canary。浏览器 replay 会在刷新后渲染相同聚合 Selection 证据，不查询 SQLite 或 Artifact Store。带凭证的真实模型场景只接受基于 evidence 的 Screen closure、Pareto closure、dev rejection、protected veto 或 promotion 分支。

## Alternatives considered

**让 Agent 读取 Selection 样本并直接判断 Candidate。** 不采用，因为模型可见样本会污染后续研究决策，并消除 Selection 与 protected evidence 的区分。

**把 Screen 与 Selection 合并为自动 workflow。** 不采用，因为结构准入与质量比较属于不同战略决策，消耗不同资源，也产生不同失败证据。Screen 后把控制权交还 Agent，能够保留每个 Tool call 一次 mutation。

**Job 丢失后重新执行全部 evaluator 调用。** 不采用，因为已完成外部工作已经是持久事实。重复执行会浪费预算，可能产生不同的随机结果，也会掩盖每个输出来自哪个 attempt。

**只预留 episode。** 不采用，因为模型调用与已评估样本 arm 都是独立稀缺资源。不对它们进行原子 reservation 会让并发 Evaluation 超过硬限制。

**使用 evaluator 自报的聚合分数。** 不采用，因为 evaluator 应生成有界任务输出，而不应拥有决策指标。由 Kernel 确定性评分可以让聚合保持可复现，并独立于模型措辞。

## Consequences

每个 shortlisted Candidate 现在都可以在冻结 evaluator 与数据集 identity 下，相对精确 checkpoint 产生持久、配对、非 protected 的 opt_val evidence。并发 preparation 不能超过 episode、模型调用或 Selection 样本预算；已完成调用的扣减会在后续失败时保留，未使用 reservation 会被释放；崩溃恢复可以复用已完成调用且不暴露私有数据。

Selection 会增加真实模型成本、私有调用账本和 evaluator 输出解析失败模式。其聚合 evidence 用于 Candidate ranking，但本身既不是 finalist eligibility，也不是 promotion decision：Pareto 与独立 dev 位于单独审批的 protected Gate 之前。成功或耗尽完成使用 [Certificate policy](2026-08-26-promotion-completion-certificate-and-goal-policy.md)与[自主多轮准入](2026-08-27-autonomous-multi-round-exhaustion-certificate.md)。产品 Prompt Optimizer 包装仍是独立于开发组合的决策。