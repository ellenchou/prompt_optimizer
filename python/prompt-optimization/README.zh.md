# Prompt Optimizer 确定性内核

[English](README.md) | 中文

该 Python 3.11+ 源码包负责持久化 Study 事实、Controller Lease generation、Hypothesis Ledger、Candidate 与 Evaluation identity、硬预算计数与预留、幂等动作审计、私有内容寻址 Artifact Store、确定性 `static-v1` Screen worker、模型驱动的 `selection-v1` evaluator 协议，以及 Harness capability 使用的盲化观测读取。它使用标准库 `sqlite3`，通过 stdin/stdout 暴露带版本的单请求 JSON 协议。

Bootstrap 是受信任的人类或部署操作：

```sh
PYTHONPATH=python/prompt-optimization/src python3 -m prompt_optimizer_kernel bootstrap --database .prompt-optimizer/studies.db --artifact-root .prompt-optimizer/artifacts --seed examples/prompt-optimizer/study.seed.json
```

Harness Provider 调用 `rpc`；自主模型不能选择 executable、模块根目录、数据库、Artifact Store 根目录、seed 文件、工作目录、Harness Session identity、Goal identity、Lease identity、worker 命令或文件系统路径。`observe` 接收 Provider 提供的可信 Session 与 Goal 事实，并返回调用方相对的 Controller 状态、聚合指标、失败簇、假设摘要、Candidate frontier identity、持久化 Evaluation 摘要、硬预算 used/reserved/remaining 计数、动态派生的动作权限和 opaque Artifact reference。Store 在组装公开值后只读取 protected canary 来拒绝字面泄漏；protected 行绝不会进入投影。

`controller_lease` 在 `BEGIN IMMEDIATE` 下提交一个原子 `acquire`、`transfer` 或 `release` 动作。事务会在持久化 Lease action 并递增 Study revision 前检查幂等重放、Study revision、生命周期资格、Session 与 Goal identity、当前所有权和单调 generation。每个 Study 最多有一个 active Lease。Fork 或无关 Session 会观察到 `held_by_other`；使用相同 Session 与 Goal identity 恢复的进程仍为 `owned`。

`hypothesis` 在 `BEGIN IMMEDIATE` 下提交一个原子 `propose`、`revise` 或 `retire` 动作。事务要求调用 Session 和 active Goal 拥有 active Controller Lease，并校验结构、引用、生命周期、幂等与 revision。动作审计会记录授权该提交的 Lease id 与 generation。自然语言陈述只接受有界结构检查，不接受语义证明。

`experiment` 接受 `materialize_candidate`、`screen_candidate` 与 `evaluate_candidate`。Candidate 物化围绕 Artifact I/O 使用两个 immediate transaction：先准备一条只保留 hash 的 action，在拒绝 symbolic link、Windows reparse point、非私有对象、identity 变化以及 hash 或大小不一致的前提下原子写入准确 UTF-8 Prompt 字节，再提交 Candidate metadata、lineage、Artifact scope、一个 `candidates` 单位和下一 revision。匹配的幂等重试会恢复或重放动作，不会重复扣减。

Screen 请求会在一个 immediate transaction 中校验 Candidate、证据、Controller、revision、profile 和可用 `episodes` 预算，然后创建一个持久化 Evaluation Run、首个 attempt、action audit 与 reservation，并把 Study 置为 `job_running`。`evaluation_execute` 通过私有 Artifact Store 读取 Candidate 内容并派生确定性结构指标。Selection 请求还要求已完成的 Screen，冻结 checkpoint/Candidate Prompt reference、可信 manifest hash、evaluator route、输出 token 上限和可选 reasoning effort，要求同时存在 target 与 guard 覆盖，并原子预留 `episodes`、`model_calls` 与 `selection_samples`。私有 `evaluation_work` RPC 返回一份有界共享请求和缺失的确定性调用坐标；`evaluation_record_call` 在同一 transaction 中保存每个已接受输出并提交对应的模型调用与样本 arm 预算单位。`evaluation_score` 根据持久化调用计算确定性的配对 boundary-F1 聚合值。`evaluation_bind` 会在执行前绑定进程内 Harness Job。Completed `evaluation_settle` 会拒绝额外结果字段，根据 Kernel 自有输入重新计算 canonical Screen 或 Selection evidence、持久化 evidence Artifact，并提交剩余 reservation。取消或失败会保留已提交的调用用量，只释放未消费单位。`evaluation_abandon` 会在 Job admission 或绑定无法完成时释放 prepared reservation。`evaluation_recover` 为可恢复的非终态 Run 递增 attempt，不会创建另一个 Run、reservation 或已完成调用。

SQLite `user_version` 为 7。该 pre-release package 不迁移旧数据库；可信部署必须 bootstrap 新数据库。

在该目录运行标准库测试：

```sh
PYTHONPATH=src python3 -m unittest discover -s tests -v
```

## 已知限制

- 文本检查只建立有界、非平凡的结构，不会证明 Hypothesis 或 Candidate Prompt 在语义上的可证伪性或研究质量。
- `static-v1` 检查确定性 Prompt 结构；`selection-v1` 在可信非 protected 样本上执行配对模型调用。两个 profile 都不读取 protected 数据，也不执行 Gate 或晋级裁决。
- Controller Lease 没有超时、heartbeat、自动故障转移，也没有针对 Controller 已提交但 Session Event 缺失情况的 reconciliation。
- 恢复要求 Harness Provider 先确认进程内 Job 已消失；Kernel 自身不能查询 Job registry。
- 完成证书与 Goal 完成 Policy 尚未实现。
