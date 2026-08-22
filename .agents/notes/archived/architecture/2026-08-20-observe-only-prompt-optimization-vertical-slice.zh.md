# Agent Note: Observe-only Prompt Optimization 纵向闭环

Status: implemented
Archived: 2026-08-21

[English](2026-08-20-observe-only-prompt-optimization-vertical-slice.md) | 中文

## 问题

自主 Prompt Optimizer 架构需要第一个可执行边界，用于证明 Harness 能够让模型持久感知 Study，同时不授予实验、数据、预算或晋级权限。只做 Service 或工具单元测试无法证明真实 Loader、agent loop、子进程、Python、SQLite、工具日志和持久化路径；调用原 Prompt 优化仓库又会违反本项目的独立所有权决策。

## 决策

第一项 capability 是包含三个 package 的只读 seam。`@deepseek-ai/dsh-prompt-optimization` 负责抽象的 `ctx.promptOptimization` Service Definition 和盲化 `Observation` 词汇。`@deepseek-ai/dsh-prompt-optimization-local` 是 Service Provider，通过 `ctx.subprocess` 调用本仓库自有的 `prompt_optimizer_kernel`，严格校验带版本的 JSON 响应，并且只发布已经验证的观测。`@deepseek-ai/dsh-tool-prompt-optimization` 是 Consumer，注册一个固定 Observe-only 提示词区段和且仅一个模型工具：`prompt_optimization_observe`。

Python package 负责带 schema 版本的 SQLite Study Store。可信部署 bootstrap 会持久化目标、Prompt hash、聚合指标、聚合失败簇、脱敏假设、硬预算计数器、仅建议动作、opaque artifact reference 和 protected 样本。普通观测绝不查询 protected sample 表，并在返回前对公开值执行递归泄漏检查。Revision fence 失败关闭，模型可见错误不携带本地进程诊断或路径。

专用 preset 只授予观测 capability；它不添加 shell、文件系统、Web、workflow、subagent 或修改工具。无密钥示例会启动真实 Loader 和 agent loop，并使用 scripted model 完成实际的 Tool -> Service -> subprocess -> Python/SQLite 往返，将调用和结果记录为 Session Event，持久化 JSONL 证据，随后推荐一个有界且可证伪的实验，同时明确否认发生过任何修改、预算消耗、protected 数据访问或晋级。

独立性 gate 会递归扫描 capability、Python、示例和 preset 根目录，拒绝源码软链接和原仓库引用，并且已经纳入 `hygiene`。`node_modules` 下的 package manager 链接和生成的 `lib` 输出不属于该源码所有权检查范围。

## 考虑过的替代方案

**将现有 Python workflow 暴露为通用子进程工具。** 不采用，因为 executable、路径和动作选择会跨越模型边界，在没有 typed capability seam 的情况下重新形成 workflow 形态的权限。

**完全使用 TypeScript 实现观测。** 本阶段不采用，因为确定性优化内核及其后续实验协议由 Python 负责；在写操作出现前建立第二套状态实现会分裂指标和持久化权限。

**立即添加修改工具。** 不采用，因为必须先用可执行证据验证观测约定、protected 数据边界、Session 证据和独立仓库 gate，才能安全评估自主写入。

**返回原始样本以便模型诊断失败。** 不采用，因为普通模型上下文不是 protected 评估边界。聚合簇、脱敏假设和 opaque evidence reference 是本阶段的最大权限。

## 测试

Python 标准库测试覆盖幂等 bootstrap、revision 与 identity 错误、不兼容 seed、预算边界、协议 envelope 和 protected canary。TypeScript 测试覆盖观测 invariant、真实本地 Provider 集成、过期 revision、严格工具投影、提示词／schema 组合和插件释放。无密钥 Loader e2e 测试会 snapshot 事件类型、精确工具调用、盲化结果事实、最终建议和持久化工具证据；流式记录与持久化记录都会拒绝 protected canary。独立性 gate 与 Cordis 配置 gate 可以分别运行。

## 影响

Harness 现在提供真正的自主感知，而非固定 workflow step：模型自主解释聚合证据并选择推荐哪个有界实验，而它看到的每项事实与权限都来自确定性代码。同一个 Service Definition 以后可以增加有界写方法，而无需向模型暴露存储或 executable 路径。

该切片刻意停在自主行动之前。它没有假设修改、实验执行、Job 恢复、Controller Lease、晋级门或完成证书。因此，Observe-only 成功只是 Shadow 或 Bounded-control 安全性的前置条件，而不是安全性证据。
