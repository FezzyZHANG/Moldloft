# Moldloft

[English](README.md) · **简体中文** · [快速开始](#安装与运行) · [使用指南（英文）](docs/v2-guide.md)

Moldloft 是供人和 agent 协作的本地工作台。你可以在这里看到团队掌握了什么、当初为什么这样决定，以及哪些工作依赖这项决定。

**当前的 v2**（`0.3.0a1`）用同一个 SQLite 数据库存放笔记、工单、Git 锚点和提案。工作台使用中文界面，内容可以用中英文书写。

笔记链接和工单依赖初始为**默认认可**，此时没有判断记录。点击单条关系，可以选择**认可**、**存疑**或**不认可**，也可以写下理由。关系判断不影响依据与反证的核对，也不改变工单能否开始。

关系任一端的版本发生变化后，已保存的判断会标为**需复核**。点击图谱底部的**关系待核对**计数，可以逐条查看当前视图中存疑、不认可或需复核的关系。

## 下一版设计提议

### 一张图，三种视角

我们提议在知识和工程之外增加产品视角。眼下要回答的问题，决定了哪些信息值得先看。

| 视角 | 重心 | 要回答的问题 |
| --- | --- | --- |
| 知识 | 命题（Claim） | 我们相信什么？什么会让我们改变看法？ |
| 产品 | 设计（Design） | 希望用户获得怎样的体验？愿意付出什么代价？ |
| 工程 | 工单（Ticket） | 下一步能做什么？还有哪些阻碍？ |

你在 Codex 里探索需求。Agent 把目标、备选方案和取舍整理成设计，带进 Moldloft。你决定先试什么，再由 agent 拆成工单。切换视角时保留当前位置，足以改变决定的异议始终可见。

### 什么时候需要把理由单独写成一条论证？

如果多个前提必须同时成立，现有的论证（`inference`）就能把它们放在一起审视。我们建议把理由写在它所解释的关系上。只有需要单独审视或复用时，才把论证列为独立条目。相关细节可以留在同一篇笔记里，方便连起来读。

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

打开 <http://127.0.0.1:8791>。进入**图谱**，在**全量**、**知识**和**工程**之间切换。
[查看示例详解](docs/v2-guide.md#try-the-three-views)。按 Ctrl+C 停止后会清理示例。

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
