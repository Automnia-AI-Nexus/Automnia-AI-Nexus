# OpenClaw defaults in Automnia

Open **Settings → Agent Behavior → OpenClaw defaults**. Expand **Agent runs, tools, skills, schedules and memory** and choose a group. Search across groups by label, option or configuration path. Edited values stay visible while you compare settings.

Choose **Save Gateway preferences** to apply the edits together. A Gateway reload may interrupt work, so save between runs. Choose **Default** or clear a number to remove an override. If another session changes the configuration first, review your edits before discarding and reloading. Agent, model and tool policies can override these defaults.

## Choose the behavior you need

| Goal | Group and control | Effect |
| --- | --- | --- |
| Encourage delegation | Subagents → When to delegate | Suggest or prefer delegation in the native agent prompt. The model still decides when to delegate. |
| Keep assignments explicit | Subagents → Require an explicit target | Require an agent ID for native subagent launches. This can block requests that leave the target implicit. |
| Give a result more time to arrive | Subagents → Result announcement timeout | Set the time allowed for a result announcement in milliseconds. The child run has a separate time limit. |
| Read dense screenshots | Context → Image detail | Choose Efficient for routine images or High when small text matters. Higher detail can consume more tokens. |
| Check long summaries | Summaries → Summary strategy | Choose Safeguard and enable Check summary quality to audit summaries and retry when needed. |
| Keep identifiers intact | Summaries → Keep exact identifiers | Strict asks the summarizer to carry exact file paths, IDs and reference numbers forward. |
| Refresh searchable session memory | Summaries → Index session memory after summaries | Run indexing in the background or wait for it before continuing. Requires a working memory index. |
| Keep large tool lists manageable | Tool discovery → Tool catalog layout | Enable the compact catalog, then choose Directory to keep a short tool list visible alongside search. Tool permissions stay in effect. |
| Inspect tool activity | Agent runs → Tool progress | Choose descriptions or raw details for clients that support OpenClaw progress. Raw details can contain local paths. |
| Follow up after a background command | Agent runs → Wake the agent | Wake the agent when an asynchronous command exits. Optionally include successful commands that produced no output. |
| Avoid a burst of old work on startup | Schedules → Skip missed recurring runs | Skip missed recurring slots on startup. One-time jobs keep their own catch-up behavior. |
| Receive failure alerts | Schedules → Send failure alerts | Use the configured delivery destination. Review job-level overrides and destination settings before relying on alerts. |
| Discover local skill changes | Skills → Watch local skills | Rescan changed files in the background. Explicit changes and startup still refresh the library. |
| Limit skill instructions | Skills → Skills shown and instruction budget | Bound the number of skills or characters included in the prompt. Very small budgets may hide useful skills. |
| Use the available package manager | Skills → Node package manager | Choose npm, pnpm, Yarn or Bun for supported dependency installs. The command must be available to the Gateway. |
| Reduce temporary file retention | Attachments → Retain temporary attachments | Choose 1–168 hours for Gateway-managed temporary attachments. Workspace files are separate. |
| Extract article text | Page reading → Extract the main article | Use Readability when fetching supported pages. Turn it off to investigate content missed by extraction. |

## Version and scope

The source of truth for these controls is the bundled OpenClaw 2026.11.6 schema. The [Automnia field list](../server/services/agents/openClawPreferences.ts) defines the editable paths, choices and limits. Existing installs keep their settings until you save. Opening the panel reads the current configuration.

For additional context, see the OpenClaw guides to [subagents](https://docs.openclaw.ai/tools/subagents), [compaction](https://docs.openclaw.ai/gateway/config-agents/heartbeat-compaction-and-streaming), [tool search](https://docs.openclaw.ai/tools/tool-search), [skills](https://docs.openclaw.ai/tools/skills-config) and [scheduled jobs](https://docs.openclaw.ai/automation/cron-jobs). Online documentation may cover newer releases.
