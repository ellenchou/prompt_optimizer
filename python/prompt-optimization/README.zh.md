# Prompt Optimizer 确定性内核

[English](README.md) | 中文

该 Python 3.11+ 源码包负责有界 Workspace JSONL 发现、preview fence 数据集导入、持久化 Study 事实、Controller Lease generation、Hypothesis Ledger、有界 CandidatePool Episode、Candidate 与 Evaluation identity、Screen Top-K 与 Pareto ranking、opt_val Causal Ledger entry、独立 dev finalist decision、continuation directive、硬预算计数与预留、幂等动作审计、私有内容寻址 Artifact Store、确定性 promotion、硬预算 exhaustion、Completion Certificate、Goal 完成授权，以及 Harness capability 使用的盲化观测读取。它使用标准库 `sqlite3`，通过 stdin/stdout 暴露带版本的单请求 JSON 协议。

`dataset_sources` 只遍历可信 Workspace 根目录，接受处于已配置数量和字节上限内的 `.jsonl` 文件，拒绝 symbolic link 与 Windows reparse point，并返回 Workspace 相对名称以及绑定 Session、Workspace 与已观测文件 identity 的 opaque handle。`dataset_preview` 要求四个 split 各提供一个 handle，在读取前后重新检查每个 source，解析 `text` 与 `gold_seg`，拒绝 split 内或跨 split 的重复输入，冻结准确 source bytes 和可信 Study 模板，并返回脱敏 preview。`dataset_commit` 在 `BEGIN IMMEDIATE` 下重新验证 preview，把每个 split 复制到私有 Artifact Store，以 revision 1 创建 Study，记录私有 source provenance，并提交一个幂等 action。提交后删除或修改 Workspace 文件不会改变已导入 Study。

Bootstrap 是受信任的人类或部署操作。它会拒绝在 Screen、Selection、dev 或 protected split 之间重复使用的输入文本，并且错误只报告 split 名称、sample identity 与输入 hash：

```sh
PYTHONPATH=python/prompt-optimization/src python3 -m prompt_optimizer_kernel bootstrap --database .prompt-optimizer/studies.db --artifact-root .prompt-optimizer/artifacts --seed examples/prompt-optimizer/study.seed.json
```

Harness Provider 调用 `rpc`；自主模型不能选择 executable、模块根目录、数据库、Artifact Store 根目录、seed 文件、工作目录、Harness Session identity、Goal identity、Lease identity、worker 命令、evaluator route、可信 manifest、Gate 阈值、promotion 目标或文件系统路径。`observe` 接收 Provider 提供的可信 Session 与 Goal 事实，并返回调用方相对的 Controller 状态、聚合指标、失败簇、假设摘要、CandidatePool Episode 与 ranking、Candidate frontier identity、持久化 Evaluation 摘要、opt_val causal entry、dev finalist decision、continuation directive、可选 promotion 与公开 Completion Certificate identity、硬预算计数、动态派生的动作权限和 opaque 公共 Artifact reference。普通评估的完整指标保存在 evidence Artifact 中；protected 行、指标、manifest identity 与 evidence 永远不会进入投影。

`controller_lease` 在 `BEGIN IMMEDIATE` 下提交一个原子 `acquire`、`transfer` 或 `release` 动作。事务会在持久化 Lease action 并递增 Study revision 前检查幂等重放、Study revision、生命周期资格、Session 与 Goal identity、当前所有权和单调 generation。每个 Study 最多有一个 active Lease。Fork 或无关 Session 会观察到 `held_by_other`；使用相同 Session 与 Goal identity 恢复的进程仍为 `owned`。

`hypothesis` 在 `BEGIN IMMEDIATE` 下提交一个原子 `propose`、`revise` 或 `retire` 动作。事务要求调用 Session 和 active Goal 拥有 active Controller Lease，并校验结构、引用、生命周期、幂等与 revision。动作审计会记录授权该提交的 Lease id 与 generation。自然语言陈述只接受有界结构检查，不接受语义证明。

`experiment` 接受 `open_episode`、`materialize_candidate`、`screen_candidate`、`select_candidates`、`evaluate_candidate`、`select_finalist` 与 `evaluate_finalist`。Episode 创建会把一个可修改 Hypothesis 绑定到 Candidate 数量上限。Candidate 物化围绕 Artifact I/O 使用两个 immediate transaction：先准备一条只保留 hash 的 action，在拒绝 symbolic link、Windows reparse point、非私有对象、identity 变化以及 hash 或大小不一致的前提下原子写入准确 UTF-8 Prompt 字节，再提交 Episode ordinal、Candidate metadata、lineage、Artifact scope、一个 `candidates` 单位和下一 revision。匹配的幂等重试会恢复或重放动作，不会重复扣减。

模型驱动的 `opt-train-screen-v1` 请求会在一个 immediate transaction 中校验 Candidate、证据、Controller、revision、可信 Screen manifest、evaluator route 与可用预算，然后创建一个持久化 Evaluation Run、首个 attempt、action audit，并预留 `episodes`、`model_calls` 与 `screening_samples`。内部 `static-v1` profile 继续用于确定性测试。Screen settlement 会计算 Boundary F1、exact match、hard validity、combined score、regression count 与确定性 utility。所有 Candidate Screen 结算后，`select_candidates` 要么提交至少两个 `shortlisted` Candidate 的确定性 Top-K，要么以空 shortlist和稳定 reason code 原子关闭 Episode。

Selection 请求要求 `episode.status = selection` 且 `candidate.status = shortlisted`，冻结 checkpoint/Candidate Prompt reference、可信 opt_val manifest hash、evaluator route、输出 token 上限、部署拥有的可选 temperature 与可选 reasoning effort，要求同时存在 target 与 guard 覆盖，并原子预留 `episodes`、`model_calls` 与 `selection_samples`。Settlement 会把 Candidate 改为 `evaluated`，写入三至五次配对重复的 mean、sample standard deviation、SEM 与 confidence bound，并派生仅来自 opt_val 的 Causal Ledger entry。`select_finalist` 应用确定性 Pareto ranking。`evaluate_finalist` 会冻结独立 dev manifest 和相同的 evaluator 设置，并预留 `episodes`、`model_calls` 与 `development_samples`；adaptive-band 与 hysteresis policy 会记录 eligible 或 rejected finalist decision，只有 eligible dev decision 才会产生 `gate_ready`。

`directive` RPC 会在未成功但已结算的 Episode 后记录且仅记录一个基于 evidence 的 `continue`、`reframe_hypothesis`、`switch_domain` 或 `mark_exhausted` decision。来源 Hypothesis 存在未完成工作时会阻止该 directive。未成功 Episode 结算后，Kernel 会在记录该 directive 前拒绝为来源 Hypothesis 重新打开 Episode，也拒绝修订或淘汰该 Hypothesis；其他 Hypothesis 的 Episode 保持独立。非终态 directive 只记录推荐的下一动作，不执行该动作。`mark_exhausted` 还要求其他 Episode 全部终态，并将 `hard_limit - used - reserved` 与完整双 Candidate Screen、Top-K、opt_val、dev 和 protected 漏斗的最小资源比较。漏斗仍可执行时返回 `EXHAUSTION_NOT_PROVEN`；预算不足时，其他 directive 返回 `EXHAUSTION_REQUIRED`。

`gate` RPC 要求唯一的 `gate_ready` Candidate、配置为三至五次配对重复的 protected manifest，以及有效的 Controller-owned revision-fenced 请求。它会冻结部署拥有的 protected manifest 与 evaluator route，验证私有 target 和 guard 覆盖，并原子预留一个 `gate_requests` 单位、一个 `protected_runs` 单位和 `2 × repeat_count` 个 `model_calls`。请求不能包含 protected 样本、期望输出、阈值、路径、来自模型工具的 evaluator override 或 promotion 指令。

私有 `evaluation_work` RPC 会为模型驱动 Screen、Selection、dev 或 protected 执行返回一份有界共享请求、缺失的确定性调用坐标和已持久化的 evaluator 设置。可信部署配置提供的可选 temperature 会保存在 Evaluation Run 中并在 recovery 后继续使用；省略时保留 provider 默认采样。`evaluation_record_call` 在同一 transaction 中保存每个已接受输出并提交对应的 model-call 预算单位；普通评估还会提交对应阶段的 sample-arm 单位。`evaluation_score` 根据持久化调用计算确定性的配对分词指标。对于 protected run，它会应用冻结 policy，持久化私有 `protected_evaluation_evidence` Artifact，并返回带 pass 或 veto 的 decision hash。`evaluation_bind` 会在执行前绑定进程内 Harness Job。

Completed `evaluation_settle` 会拒绝额外结果字段，并根据 Kernel 自有输入重新计算 canonical evidence。普通 Screen、Selection 与 dev settlement 会暴露决策所需的聚合指标和公共 evidence reference。Selection 只会把 `shortlisted` 结算为 `evaluated`；只有 dev 会把 `finalist` 结算为 `gate_ready` 或 `ineligible`。Protected settlement 会保留私有指标与 evidence，只暴露 decision、稳定 reason code、重复次数、decision hash 和 promotion 标志。Pass 会在同一 transaction 中插入唯一 promotion 与确定性 promotion Completion Certificate、把 Candidate 标记为 `promoted`、将 Study 转为 `completed` 并递增 revision；veto 会把 Candidate 标记为 `vetoed`，并让 Study 回到 `exploring`。Promotion Certificate 重新验证使用 promotion 引用的 passing Gate，不会因为 Study 保留了更早的 veto 而拒绝成功结果。合法 `mark_exhausted` directive 会原子把 Study 转为 `exhausted`，并插入一份独立 exhaustion Certificate，绑定来源 Episode、Hypothesis、确定性预算 reason code、不足预算名称、Goal objective、预算审计和 Artifact 清单。

`goal_completion_authorization` RPC 只接受可信 Harness Session、Goal phase、Goal identity 与 Goal-objective hash 字段。它会选择唯一匹配的 promotion 或 exhaustion Certificate，并从权威记录重建 canonical payload 以及适用的指标、decision、exhaustion、预算与 Artifact hash，再返回公开投影。Certificate 缺失、有歧义、属于旧 objective 或被篡改时会 fail closed。

取消或失败会保留已提交的调用用量，只释放未消费单位。已绑定的 protected 失败会提交已经批准的 Gate request 与 protected run；派发前的 `evaluation_abandon` 只提交 Gate request，并释放 protected-run 与 model-call reservation。`evaluation_recover` 为可恢复的非终态 Run 递增 attempt，不会创建另一个 Run、reservation 或已完成调用。

SQLite `user_version` 为 17。该 pre-release package 不迁移旧数据库；可信部署必须 bootstrap 新数据库。

在该目录运行标准库测试：

```sh
PYTHONPATH=src python3 -m unittest discover -s tests -v
```

## 已知限制

- 文本检查只建立有界、非平凡的结构，不会证明 Hypothesis 或 Candidate Prompt 在语义上的可证伪性或研究质量。
- Protected 协议只实现针对一份可信 manifest 的一套确定性 policy；policy 版本化和多套 protected 数据仍是后续工作。
- Controller Lease 没有超时、heartbeat、自动故障转移，也没有针对 Controller 已提交但 Session Event 缺失情况的 reconciliation。
- 恢复要求 Harness Provider 先确认进程内 Job 已消失；Kernel 自身不能查询 Job registry。
- Kernel 当前支持一套最小漏斗 exhaustion policy；其他研究价值停止规则与操作者强制终止不属于 Certificate 授权范围。
