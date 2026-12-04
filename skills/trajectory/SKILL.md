---
name: trajectory
description: >-
  Inspect, visualize, search, compare, and export Antigravity model execution
  trajectories (/trajectory) using Trajectory Lens in Official Safe Mode: turn/step
  ledgers, parallel execution DAGs, subagent waterfalls, token & cache analytics,
  plain-language guides, and offline HTML/Markdown reports.
---

# Trajectory Lens Skill (`/trajectory`)

Use this skill when the user wants to inspect, debug, analyze, compare, or export Antigravity agent execution trajectories (e.g., `/trajectory`, "查看模型轨迹", "分析耗时和缓存", "导出轨迹报告", "对比两次会话").

## Tool Selection Guide

1. **Interactive Visualization / Dashboard (`open_trajectory_lens`)**:
   - Call `open_trajectory_lens` when the user wants to open the visual trajectory dashboard in the side pane or inspect the live timeline, DAG execution graph, subagent waterfall, token/cache pulse, or session comparison.
   - All arguments (`conversationId`, `tab`, `plainGuide`) are optional; calling with `{}` loads the latest active session.

2. **Concise Text Summary (`trajectory_summary`)**:
   - Call `trajectory_summary` when the user asks in chat for a breakdown of turns, tool usage, errors, prompt-cache hit rate, bottlenecks, or plain-language explanation without needing a full visual report.

3. **Targeted Step / Error Search (`trajectory_search`)**:
   - Call `trajectory_search` when looking for specific tool calls, file touches, error messages, keywords, or regex matches inside a session's full transcript.

4. **Offline Archival Export (`trajectory_export`)**:
   - Call `trajectory_export` with `format: "html"` (standalone interactive replay page) or `format: "markdown"` (audit report).
   - Always include the returned clickable `[filename](file:///...)` link in your reply.

5. **Antigravity Compatibility Audit (`trajectory_compat_check`)**:
   - Call `trajectory_compat_check` when the user asks to check or adapt Trajectory Lens after an Antigravity version upgrade.

## Antigravity 版本升级自适配流程

当 Antigravity 客户端升级或出现新版本提示（如 UI 顶栏出现 `待适配` 徽章）时，按以下步骤自适配：
1. 先调用 `trajectory_compat_check` 工具，扫描当前 `ANTIGRAVITY_LS_VERSION`、内置技能文档中的宿主限制（`maxInFlight`、payload 上限等）、新增未归类工具名、未知 step 类型或新增 JSON 字段。
2. 如发现新增工具或字段，更新源码中的工具分类表与摘要逻辑；若仅需同步版本基线与重新构建部署，在插件源码根目录执行：
   ```bash
   npm run adapt
   ```
   该命令会自动完成 `build:ui` -> `test` -> `install:global`（含 `RefreshMcpServers`）-> `pack:release` -> 写入 `compat-state.json` 基线。

## Output & Honesty Rules

- Operate strictly in **Official Safe Mode** (local transcripts + passive lifecycle hooks, no proxy).
- Be transparent about Antigravity's native trajectory boundaries if the user asks: `thinking` is the official thought summary, built-in base system prompts are not logged, and historical fork launches a new handoff conversation rather than mutating the original timeline.
