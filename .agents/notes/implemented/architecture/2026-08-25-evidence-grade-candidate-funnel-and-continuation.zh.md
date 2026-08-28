# Agent Note: Evidence-grade Candidate 漏斗与 continuation directive

Status: implemented

[English](2026-08-25-evidence-grade-candidate-funnel-and-continuation.md) | 中文

## Problem

单个 Candidate 加一次结构 Screen 无法支撑自主 Prompt Optimization。研究循环需要有界 Candidate 多样性、低成本经验性筛选、重复的非 protected 比较、确定性多目标选择、独立开发集证据，以及没有 Candidate 可晋级时的显式处理方式。这些阶段不能暴露可信样本，也不能让模型提交分数、阈值、ranking、eligibility、protected decision 或 promotion 指令。

Harness Agent 必须保持唯一战略路由器。把漏斗编码为固定 workflow 会隐藏研究选择、使失败分支变为隐式行为，并把可独立审计的 mutation 合并进一条执行路径。

## Decision

SQLite schema version 16 与 Observation schema version 11 把 Candidate 漏斗表示为显式持久事实。一个 Episode 会把可修改 Hypothesis 绑定到二至八个 Candidate 的数量上限。Candidate 物化会分配稳定的 Episode 内 ordinal，并保留内容寻址 Prompt identity 与父代 lineage。每个 Hypothesis 最多存在一个 `open` Episode，不同 Hypothesis 可以分别拥有未完成 Episode。

每个 Candidate 首先针对部署拥有的 opt_train manifest 执行一次 checkpoint/Candidate 配对的 `opt-train-screen-v1`。Kernel 会冻结 evaluator route，预留 `episodes`、`model_calls` 与 `screening_samples`，私下 checkpoint 输出，计算 Boundary F1、exact match、hard validity、combined score、regression count 与确定性 utility，并记录 pass 或 reject 原因。`static-v1` 仅保留为内部确定性测试 profile。

Episode 中所有 Candidate 到达 Screen 终态后，`select_candidates` 会按照确定性 utility、target 与 overall combined-score 增益、Prompt 字节数和 Candidate identity 排序通过者。配置的 Top-K 会变成 `shortlisted`。如果 survivor 少于两个，Kernel 会以空 shortlist 和带 reason code 的 ranking 原子关闭 Episode，因此不会留下无法推进的 open CandidatePool。

每个 shortlisted Candidate 会在可信 opt_val split 上执行配对 `selection-v1` 调用。Kernel 要求三至五次配对重复，并计算其 mean、sample standard deviation、SEM、confidence bound、hard-validity 与 parse-failure 事实，以及 fixed-badcase 和 new-regression count。Settlement 只会把 `shortlisted` 改为 `evaluated`，并派生仅来自 opt_val 的 Causal Ledger entry；dev 与 protected evidence 永远不会进入该账本。

`select_finalist` 会应用部署拥有的安全下限，并根据 target combined-score lower bound、overall combined-score lower bound、badcase recovery rate 与 Prompt growth 计算确定性 Pareto dominance。它记录 frontier、ranking、拒绝原因以及最多一个 `finalist`。没有可接受 Candidate 时，Episode 会在没有 finalist 的情况下关闭。

Finalist 会在独立 manifest 上执行三至五次配对 `dev-v1`。Eligibility policy 会组合 opt_val 与 dev confidence bound、hard-validity 与 parse-failure 约束、自适应 low/mid/high band、high-band hysteresis，以及有界 late-round exception。Eligible decision 是 `finalist` 进入 `gate_ready` 的唯一路径；reject 会把 Candidate 改为 `ineligible` 并关闭 Episode。Protected evaluation 要求相同的三至五次配对重复范围，并且仍是后续经人工批准的 veto，并且不会进入 Screen、Top-K、Pareto、dev eligibility 或普通 causal evidence。

## Continuation ownership

一个已结算但未成功的 Episode 可以接受一次带 revision fence 的 `continue`、`reframe_hypothesis`、`switch_domain` 或 `mark_exhausted` directive。请求必须引用属于该 Episode 的聚合 CandidatePool、opt_val causal 或 finalist evidence。Kernel 会持久化 directive、来源 Hypothesis 与 Episode、目标 cluster、evidence reference、rationale、推荐的下一动作、Controller identity 和 revision 转换，但永远不会执行推荐的 Hypothesis 或 Episode mutation。

同一来源 Hypothesis 存在未完成 Episode 时会阻止方向切换。未成功 Episode 结算后，缺失 directive 会阻止该 Hypothesis 打开另一个 Episode，也会阻止修订或淘汰该 Hypothesis。其他 Hypothesis 的未完成 Episode 不会阻止该 directive 或独立工作，因为它代表不同的研究分支。任何 active Evaluation 仍会在 Study 范围内阻止 mutation。Agent 必须在 directive 后重新观测，再决定是否提交下一个原子动作。

## Harness routing and presentation

每次 mutation 与 Evaluation settlement 都会把控制权交还 Harness Agent。Agent 观测当前权限与 evidence、选择一个 Tool、只在受阻时等待返回的 Harness Job，并在 settlement 后再次观测。Local Provider 协调子进程与 Job lifecycle，但不会选择 Candidate 或自动推进阶段。Web 插件根据 Session 记录重建 Episode、ranking、causal、finalist、directive 与预算摘要，不会成为 workflow controller，也不会读取私有存储。

## Verification

Python 测试覆盖 Candidate limit 与 ordinal、opt_train Screen 评分和预算、确定性 Top-K 与 survivor 不足时的原子关闭、仅 shortlisted 可执行的 Selection、K 次重复统计、Causal Ledger 隔离、Pareto ranking、独立 dev eligibility 与 reject、自适应 band 与 hysteresis、directive evidence 作用域、幂等、同 Hypothesis 阻断、不同 Hypothesis 独立性，以及 protected 数据排除。TypeScript 测试覆盖封闭请求与结果解析、带品牌 identity、lifecycle invariant、exact Agent 与 Goal 绑定、Job 顺序与 recovery、Tool 校验、Session Event 和 Web 投影。

无密钥、snapshot 与 Web replay 场景会执行双 Candidate 成功路径直到 revision 22，并验证六个 Evaluation Job、确定性 ranking 与 eligibility 事实、预算记账、promotion 和私有数据排除。带凭证的真实模型场景只接受基于 evidence 的 Screen closure、Pareto closure、dev rejection、protected veto 或 promotion；每个未成功但已结算的 Episode 都会记录 continuation directive。

## Alternatives considered

**把漏斗编码为一个 workflow。** 不采用，因为 Candidate 生成、筛选、ranking、evaluation、continuation 与 Gate entry 是具有不同 evidence 和失败状态的战略决策。每个原子动作后交还控制权，可以保持 Agent 自主，并让每次转换可见。

**让 Agent 对 Candidate 排序或计算置信阈值。** 不采用，因为模型生成的算术与阈值选择既不确定，也不受部署治理。Kernel 根据可信输入计算指标与 policy decision。

**复用 opt_val 作为 dev eligibility。** 不采用，因为研究循环可以适应模型可见的 opt_val evidence。独立 dev split 会在 protected evaluation 前提供另一项非 protected 检查。

**使用单一标量分数代替 Pareto selection。** 不采用，因为 target 改进、overall quality、已修复 badcase 与 Prompt growth 表示不同权衡。Pareto filtering 会在确定性 tie-break 前保留非支配选项。

**让任意未完成 Episode 阻止 continuation。** 不采用，因为无关 Hypothesis 是独立研究分支。只有 directive 来源 Hypothesis 的未完成工作会让其下一方向产生歧义。

**自动执行 directive。** 不采用，因为 directive 是持久战略决策，不是修改另一个 Hypothesis 或启动另一个 Episode 的权限。新的 observation 与独立 Tool call 会保留 revision fence 和可审计性。

## Consequences

开发组合可以使用经验性 Screen evidence、重复 opt_val 统计、确定性 Pareto selection、独立 dev eligibility 与 protected promotion 评估有界 Candidate 集，同时保持原始评估数据私有和预算持久。失败 Episode 会明确终止，并留下基于 evidence 的 continuation 记录，而不会无声停滞。

[Completion Certificate 与 Goal policy](2026-08-26-promotion-completion-certificate-and-goal-policy.md)会授权两类终态，[自主多轮续行与 exhaustion certification](2026-08-27-autonomous-multi-round-exhaustion-certificate.md)则让已记录 directive 进入后续由 Agent 选择的 Round，而不会由 Kernel 内部执行。仓库仍不发布可写产品 Prompt Optimizer preset 或 Bundle。
