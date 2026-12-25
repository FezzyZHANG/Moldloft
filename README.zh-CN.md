# Moldloft

[English](README.md) · **简体中文** · [快速开始](#安装与运行) · [使用指南（英文）](docs/v2-guide.md)

Moldloft 是供人和 agent 协作的本地工作台。你可以在这里看到团队掌握了什么、当初为什么这样决定，以及哪些工作依赖这项决定。

**当前的 v2**（`0.3.0a1`）用同一个 SQLite 数据库存放笔记、工单、Git 锚点和提案。工作台使用中文界面，内容可以用中英文书写。

笔记链接和工单依赖初始为**默认认可**，此时没有判断记录。点击单条关系，可以选择**认可**、**存疑**或**不认可**，也可以写下理由。关系判断不影响依据与反证的核对，也不改变工单能否开始。

关系任一端的版本发生变化后，已保存的判断会标为**需复核**。点击图谱底部的**关系待核对**计数，可以逐条查看当前视图中存疑、不认可或需复核的关系。

## 一张图，三种视角

可以从**全量**开始，也可以按眼下的问题选择视角。切换视角或在图谱和表格之间切换时，工作台会保留选中项。

| 视角 | 要回答的问题 | 怎么看 |
| --- | --- | --- |
| **知识**（Knowledge） | 我们相信什么？什么会让我们改变看法？ | 选择**命题**，追溯命题的依据。点开折叠的论证连线，可以读到推理过程，核对论证与结论之间的关系。 |
| **产品**（Product） | 希望用户获得怎样的体验？愿意付出什么代价？ | 设计、决策和未解问题最醒目，出处显示在较小的卡片上。 |
| **工程**（Engineering） | 下一步能做什么？还有哪些阻碍？ | 默认选择**仅工单**，显示工单和依赖。选择**执行相关**可查看相关笔记。 |

要在产品视图中展示设计，在普通笔记的标题开头写 `Design · ` 或 `设计 · `，再接设计名称。笔记类型保持不变。折叠论证也会保留原有的论证笔记（`inference`）及其链接。

## 下一版设计提议

### 从需求到设计

我们设想你在 Codex 里探索需求，agent 把目标、备选方案和取舍整理成设计，带进 Moldloft。你决定先试什么，再由 agent 拆成工单。切换视角时，足以改变这项决定的异议应当始终可见。

### 什么时候需要把理由单独写成一条论证？

我们建议把理由写在它所解释的关系上。如果多个前提需要放在一起审视，或这段论证还会被复用，就把它单独写成一篇笔记。

### 双语交流，英文笔记为准

我们提议将澄清后的英文笔记存入 SQLite，作为工程实现与 agent 协作的共同依据。交谈、书写和提出修订时可以用中文、英文，也可以混用。Agent 应把语音转写稿当作草稿，直接修正明显的语法和识别错误。如果不同理解会影响接下来的工作，就先问清楚。若结论超出了证据能支持的范围，就提出质疑。

界面文案拟采用经过审校的译文。客户端可以选用小模型，按需起草中文标题和摘要。译文归属同一条笔记，对应具体的英文版本。翻译期间可以继续编辑。迟到的译文不能覆盖较新的内容或人工校订。

## 安装与运行

在源码仓库根目录操作，使用带 SQLite FTS5 的 Python 3.10 或更新版本。当前研究示例使用临时工作区和模拟数据。

**macOS 或 Linux**

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -e .
moldloft demo --research
```

**Windows PowerShell**

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -e .
moldloft demo --research
```

打开 <http://127.0.0.1:8791>，进入**图谱**，按示例[试用四种视图](docs/v2-guide.md#try-the-four-views)。按 Ctrl+C 停止后会清理示例。

需要长期保存时，若已有旧库，请先[备份](#导出与恢复)。运行 `moldloft serve` 并打开 <http://127.0.0.1:8787>。
[工作区配置](docs/v2-guide.md#locate-the-workspace-and-repositories) · [连接 MCP 客户端](docs/v2-guide.md#connect-an-mcp-client)

### 用 Git 核对命题

`moldloft verify` 对照已配置的仓库检查锚点。[Git 锚点与核验](docs/v2-guide.md#verify-a-claim-against-git)

### 导出与恢复

升级前，先停止所有写入进程并备份数据库和镜像。首次打开会把 schema 1 或 2 升级到 schema 3。首次保存或导入关系判断时，数据库会升级到 schema 4，旧版将无法打开。含关系判断的归档使用格式 3，其余归档使用格式 2。
[Markdown 与 YAML 归档](docs/v2-guide.md#export-and-restore)

### 开发检查

用 `python -m pip install -e ".[dev]"` 安装开发依赖，然后运行 [Python 和 Node 测试](docs/v2-guide.md#development-checks)。

[架构](ARCHITECTURE.md) · [工作台设计](DESIGN.md) · [UI 设计指北](docs/UI-GUIDE.md) · [MCP](MCP.md) · [更新记录](CHANGELOG.md) · [开发约定](AGENTS.md)
