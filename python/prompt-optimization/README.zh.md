# Prompt Optimizer 确定性内核

[English](README.md) | 中文

该 Python 3.11+ 源码包负责持久化 Study 事实、Hypothesis Ledger、幂等修改动作审计日志，以及 Harness capability 使用的盲化观测读取。它使用标准库 `sqlite3` 模块，通过 stdin/stdout 暴露带版本的单请求 JSON 协议。

Bootstrap 是受信任的人类或部署操作：

```sh
PYTHONPATH=python/prompt-optimization/src python3 -m prompt_optimizer_kernel bootstrap --database .prompt-optimizer/studies.db --seed examples/prompt-optimizer/study.seed.json
```

Harness Provider 调用 `rpc`；自主模型不能选择 executable、模块根目录、数据库、seed 文件或工作目录。`observe` 返回聚合指标、失败簇、假设摘要、硬预算计数器、动态派生的动作权限和 opaque artifact reference。Store 在组装公开值后只读取 protected canary 来拒绝字面泄漏；protected 行绝不会进入投影。

`hypothesis` 在 `BEGIN IMMEDIATE` 下提交一个原子 `propose`、`revise` 或 `retire` 动作。事务依次完成幂等重放查找、revision 与生命周期检查、文本结构校验、cluster 与 artifact 作用域检查、账本修改、canonical 请求／结果审计持久化，以及单步 revision 递增。每个 operation 都要求调用方拥有的 hypothesis id、evidence reference 和 rationale。`propose` 与 `revise` 还要求 statement、拒绝条件和目标 cluster；`retire` 会记录显式的 `retired` 状态并拒绝替换字段。

SQLite `user_version` 为 2。该 pre-release package 不迁移版本 1 数据库；打开旧 schema 会失败，可信部署必须 bootstrap 新数据库。

在该目录运行标准库测试：

```sh
PYTHONPATH=src python3 -m unittest discover -s tests -v
```

## 已知限制

- 文本检查只建立有界、非平凡的结构，不会证明自然语言陈述在语义上的可证伪性或科研质量。
- 假设提交只持久化账本；不提供 Controller Lease、Harness Session/Goal 绑定、实验执行、Candidate 物化、预算扣减、晋级或恢复方法。
