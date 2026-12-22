# Moldloft

[English](README.md) · **简体中文** · [快速开始](#安装与运行) · [使用指南（英文）](docs/v2-guide.md)

Moldloft 是供人和 agent 协作的本地工作台。你可以在这里看到团队掌握了什么、当初为什么这样决定，以及哪些工作依赖这项决定。

**当前的 v2**（`0.3.0a1`）用同一个 SQLite 数据库存放笔记、工单、Git 锚点和提案。工作台使用中文界面，内容可以用中英文书写。

## 下一版设计提议

### 一张图，三种视角

眼下要回答的问题，决定了哪些信息值得先看。

| 视角 | 重心 | 要回答的问题 |
| --- | --- | --- |
| 知识 | 命题（Claim） | 我们相信什么？什么会让我们改变看法？ |
| 产品 | 设计（Design） | 希望用户获得怎样的体验？愿意付出什么代价？ |
| 工程 | 工单（Ticket） | 下一步能做什么？还有哪些阻碍？ |

你在 Codex 里探索需求。Agent 把目标、备选方案和取舍整理成设计，带进 Moldloft。你决定先试什么，再由 agent 拆成工单。切换视角时保留当前位置，足以改变决定的异议始终可见。

### 什么值得放进图里？

当一个想法值得单独审视或复用时，就给它一个节点。相关细节可以写在同一篇文档里，方便连起来读。

关系也可以有自己的状态。团队可以接受一项研究对已测站点的结论，同时质疑把它推广到未见站点的做法。每条关系分别记录判断、理由和审阅时的版本。若多个前提合在一起才能支持结论，就保留完整的论证。

### 双语交流，英文笔记为准

交谈和书写可以用中文、英文，也可以混用。语音转写稿先当草稿。Agent 应直接修正明显的语法和识别错误。如果不同理解会影响接下来的工作，就先问清楚。若结论超出了证据能支持的范围，就提出质疑。

按澄清后的意思写成英文笔记，存入 SQLite，作为工程实现与 agent 协作的共同依据。读者可以用任一种语言提出修订。

界面文案采用经过审校的译文。客户端可以选用小模型，按需起草中文标题和摘要。译文归属同一条笔记，对应具体的英文版本。翻译期间可以继续编辑。迟到的译文不能覆盖较新的内容或人工校订。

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

打开旧库前，先停止所有写入进程并备份数据库。首次打开会把 schema 1 或 2 原地升级到 schema 3。
[Markdown 与 YAML 归档](docs/v2-guide.md#export-and-restore)

### 开发检查

用 `python -m pip install -e ".[dev]"` 安装开发依赖，然后运行 [Python 和 Node 测试](docs/v2-guide.md#development-checks)。

[架构](ARCHITECTURE.md) · [工作台设计](DESIGN.md) · [UI 设计指北](docs/UI-GUIDE.md) · [MCP](MCP.md) · [更新记录](CHANGELOG.md) · [开发约定](AGENTS.md)
