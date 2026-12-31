# Distribute an Automnia agent

Download [Robin, a morning briefing specialist](examples/briefing.agent) using GitHub’s **Download raw file** button. Keep the `.agent` extension. The file contains two skills and sample knowledge. It requires a version of Automnia with **Import .agent** in Recruit.

## Install and verify

1. Open **Recruit → Import .agent** and choose the downloaded file. Selecting it only prepares a draft.
2. Check the name and role. Use a new agent ID. Automnia creates a separate workspace and refuses to merge files into an existing folder.
3. Choose the model and permissions. A package cannot request credentials, grant itself tools, select a provider, or configure a schedule. The draft starts with read and session status access. File access can expose private information. Only install from a trusted source.
4. Expand **Review store package**. Inspect each skill and the generated Markdown files, especially memory and tool guidance. Treat them as instructions that could influence future actions. Choose **Install agent**. Check any warnings before assigning work.
5. In Agent Chat, ask Robin to summarize these records with the daily brief skill.

> Today is Wednesday. A12 was due Monday and is open. B20 shipped Tuesday. C30 is due Friday. Which orders are late?

Expect only A12. Check the manual reply skill separately. Test a real data source before setting up a recurring mission.

## Publish a package

Use the [sample file](examples/briefing.agent) as your template. Serve UTF-8 JSON as a download with a filename such as `briefing.agent`. The maximum file size is 256 KiB. The format is strict. Extra keys, scripts as separate files, archive entries, and arbitrary installation paths are unsupported.

| Field | Required | Meaning |
| --- | --- | --- |
| `format` | Yes | Literal `automnia.agent/v1` |
| `name`, `role` | Yes | Single lines up to 60 and 120 characters |
| `personality`, `instructions` | Yes | Working style and operating instructions for SOUL.md and AGENTS.md |
| `memory`, `tools` | No | Initial notes for MEMORY.md and guidance for TOOLS.md |
| `skills` | No | Up to 12 embedded Markdown skills |

Each skill needs a unique `id` starting with a lowercase letter, followed by lowercase letters, digits or single internal hyphens (48 characters maximum), a single-line `description` (240 characters maximum), and `instructions`. Each long text field allows 16,000 characters. Use `manual: true` in the JSON object to exclude a skill from automatic model invocation.

Automnia writes each skill to `skills/store-<id>/SKILL.md` inside the new workspace and includes the prefixed name in the agent’s skill selection. The app generates OpenClaw front matter and lets users invoke skills directly. Store files are unsigned. This format does not verify publisher identity. Distribute only through a trusted channel and never include customer data or secrets.
