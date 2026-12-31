# Automnia desktop user guide

[Watch Mira work with three agents](https://automnia.app/#team-stories) · [Try the workshop](nuance-live.md) · [Find a control](AUTOMNIA_UI_REFERENCE.md) · [Get help](BETA_SUPPORT.md)

Start with a single question in Agent Chat. Once the answer looks right, bring in teammates, give each one a responsibility and review the result. This guide covers the current desktop source. Check the [release notes](BETA_RELEASE_NOTES.md) if your installer looks different.

## Table of contents

- [1. Mental model](#1-mental-model)
- [2. Quick start](#2-quick-start)
- [2.1. Account activation and offline access](#21-account-activation-and-offline-access)
- [2.2. Ask Mira to coordinate a team](#22-ask-mira-to-coordinate-a-team)
- [2.3. Work without opening the main window](#23-work-without-opening-the-main-window)
- [3. Main surfaces](#3-main-surfaces)
- [4. Agent design](#4-agent-design)
- [5. Model and provider setup](#5-model-and-provider-setup)
- [6. Workspaces and file boundaries](#6-workspaces-and-file-boundaries)
- [7. Missions](#7-missions)
- [8. Scheduling](#8-scheduling)
- [9. Monitor and recovery](#9-monitor-and-recovery)
- [10. Plugins and channels](#10-plugins-and-channels)
- [11. Doctrine, skills, and memory](#11-doctrine-skills-and-memory)
- [12. Approval gates](#12-approval-gates)
- [13. Useful workflows](#13-useful-workflows)
- [14. Feedback and beta reports](#14-feedback-and-beta-reports)
- [15. Troubleshooting](#15-troubleshooting)
- [16. Glossary](#16-glossary)

---

## 1. Mental model

An **agent** has a name, instructions, a model, a workspace and permissions. The **Agent Registry** is your roster. Select an agent to talk to it, or use **Deploy** to add it to the **Active Party** for a mission. A live call has its own **Mode** for deciding who can receive work.

For a safe first run, use the numbers in this guide. You can test the whole conversation without sharing files or connecting a store.

## 2. Quick start

1. Install the [desktop app for your platform](INSTALLER_SUPPORT.md) and sign in. Leave it open during first-run setup. If the Gateway is migrating, check progress in **Monitor**.
2. Open **Recruit**, choose a template, review the name, model and workspace, then select **Create Agent**. Keep permissions limited to what the task needs.
3. Choose **Workspace** and select the agent in **Agent Chat**. Check the recipient above the messages. Send the prompt below.
4. Check that the agent counts **105 people** and spots a **three-seat shortfall**. If you see **Attention**, expand the step to see what needs review. Check the most recent output before retrying.

> Our workshop has 93 guests and 12 staff. The Loft has 112 seats, but the stage takes up 10. Will everyone fit? Show your counts. Use only these figures.

### 2.1. Account activation and offline access

Use the email linked to your purchase. Follow the activation prompts if the account is new. For a returning account, use the linked sign-in method. If Google sign-in is available, select the matching email. Keep license keys, passwords and provider credentials out of chat and support screenshots.

**Settings → Account** shows your current plan and credits. Starter uses Automnia credits and requires online verification. On an eligible Pro plan you can connect a provider and choose the route order. A local provider may support offline model work after activation. Hosted models, Nuance calls and remote integrations need connectivity.

### 2.2. Ask Mira to coordinate a team

Open **Recruit → Nuance Labs** to set up Mira using your Nuance key. In **Agents**, select **Live** on her card. Set **Mode** to **All agents** and review **Access** and **Sharing**. Choose **Start call** to speak or type first and choose **Call & send**. Enable the microphone during the call if you want to speak.

> Elena, check whether 93 guests and 12 staff fit in a room with 110 seats. Marcus, check a $2,150 quote against a $2,200 budget. Mira, give me the spare seats and the amount left. Use only these figures. Draft only.

Go to Agent Chat or Monitor while Mira is speaking. [The floating call panel](nuance-live.md#work-across-tabs-during-a-call) keeps the same conversation and controls available. Minimize it to make room for your work.

Open **Team activity** during a call and check the replies in **Workspace**. Expect five seats and $50 left. **End call** closes the call. Check outstanding assignments separately. Live time is billed through Nuance and each agent uses its own model route.

In the [workshop tutorial](nuance-live.md), the host speaks to Mira, pastes three quotes into the call and checks two agents’ assumptions in **Workspace**. After the corrections, a second call uses **Chat only** to check the decision against a new headcount. Paste the confirmed figures into that call so Mira has the right context.

![Marcus’s corrected venue comparison in Agent Chat](assets/readme/automnia-agent-chat.png)

To practice without a call, open **Workspace**, choose Mira and three teammates, put Mira first in **Teamwork → Team order** and choose **Parallel**. Send the group brief from [the prompt sheet](../infra/gcloud/shopify-theme/assets/an-mira-workshop.txt). Wait for the lead’s review, then open individual conversations for follow-ups.

[Read the transcript](mira-transcript.md) · [Download captions](assets/academy/mira.vtt)

### 2.3. Work without opening the main window

In **Settings → Cursor Agent**, choose **Agent for the pointer**. Review clipboard sharing and enable the feature. Hide the main window while Automnia stays running, then hold the left mouse button for three seconds. Inspect any text, images and files in the popup before sending. Press **Esc** to close it.

With Mira selected, **Automnia Nuance replies** offers **Agent Chat only**, **Voice only** or **Circular video + voice**. Turn on **Orchestration mode** for team tasks. The pointer keeps the Automnia emblem and the popup identifies the selected agent.

## 3. Main surfaces

| Where to go | What you can do |
| --- | --- |
| **Recruit** | Add an agent and configure its initial identity and permissions. |
| **Workspace** | Read Agent Chat, switch conversations, review work and send a brief through **Teamwork**. |
| **Agents** | Manage the registry, use **Chat** or **Live**, edit profiles and build the active party. |
| **Quick Links → Open missions** | Create a structured plan with a goal, owners, timing and verification. |
| **Monitor** | Review Gateway health, runs, scheduled jobs, sessions and logs. |
| **Plugins** | Connect and manage supported providers, tools and channels. |
| **Settings** | Review your account, appearance, Cursor Agent, voice and runtime preferences. |
| **Help** | Ask Automnia Assistant about a workflow or a control. |

## 4. Agent design

Give each agent one responsibility and a way to check its work.

| Area | What to configure |
| --- | --- |
| **Identity** | Name, portrait, class, role, tags, tone, description. |
| **Model lane** | Primary model, fallback models, provider setup, thinking level, timeout. |
| **Workspace** | Repo, docs folder, content folder, support export, store data, or no file access. |
| **Doctrine** | Operating style, rules, tool policy, memory, and mission instructions. |
| **Skills** | Reusable procedures, project playbooks, plugin-provided capabilities. |
| **Policy** | Sandbox behavior, allowed tools, denied tools, approval rules. |
| **Schedule** | Cadence defaults, watch mode, loop mode, recovery behavior. |

Useful agent patterns:

| Agent | Good for |
| --- | --- |
| Customer Service Agent | Review messages, prepare replies, group issues, and flag escalations. |
| Store Operator | Inspect inventory, orders, products, content, SEO tasks, and promotion ideas. |
| Content Producer | Plan scripts, hooks, titles, descriptions, launch posts, and media workflows. |
| Code Crew | Split work across architect, builder, reviewer, tester, and release-check agents. |
| Research Desk | Compare sources and return a decision-ready brief. |
| Watcher | Monitor products, prices, releases, jobs, alerts, competitor changes, or system signals. |
| Personal Operator | Prepare reminders, summaries, plans, drafts, errands, and routine check-ins. |
| Commander | Delegate work to specialists and return one final report. |

---

## 5. Model and provider setup

Open **Agents → Edit → Model**. Choose a model and select **Connect provider** if prompted. Use **Browser sign-in** or **API key** when offered. After browser sign-in, return to Automnia and check that the model saved. Expand **Backup models** to add alternatives in the order you want them tried.

For shared settings such as delegation, tool search and summary quality, see [OpenClaw defaults](gateway-preferences.md).

Common model lanes include:

- OpenAI-compatible API providers.
- Anthropic-style message providers.
- Google Gemini or Vertex-style providers.
- Local or self-hosted model routes when configured through compatible tooling.
- API-key-backed provider flows where supported.
- OAuth or subscription-backed provider flows where supported.
- Media-capable model/tool routes when configured.

Recommended setup pattern:

1. Start with one dependable primary model.
2. Add one fallback.
3. Set timeout and thinking level.
4. Send a short test message in Agent Chat.
5. Check Monitor for the route used.
6. Use the agent in missions, channels, or schedules after the direct path works.

### Google Vertex AI: one-time local sign-in

Vertex models use Google Application Default Credentials (ADC). You do **not** need a Google OAuth client secret or a Vertex API key in Automnia AI.

Use Google's guided setup—it installs or finds the Cloud CLI, asks for your project ID, signs in with ADC, sets the quota project, enables Vertex AI, and verifies access:

```bash
# macOS / Linux
bash <(curl -sSL https://storage.googleapis.com/cloud-samples-data/adc/setup_adc.sh)
```

```powershell
# Windows PowerShell
powershell -c "iex (irm https://storage.googleapis.com/cloud-samples-data/adc/setup_adc.ps1)"
```

Manual setup remains available if preferred:

```bash
gcloud auth application-default login
gcloud config set project YOUR_PROJECT_ID
gcloud services enable aiplatform.googleapis.com --project YOUR_PROJECT_ID
```

Then choose any `google-vertex/...` model. The app reads the ADC project and refreshes its access token automatically. Your Google Cloud project still needs billing enabled and the signed-in identity needs the Vertex AI User role.

---

## 6. Workspaces and file boundaries

Workspaces keep agent work scoped.

Good workspace examples:

- Code repo.
- Docs folder.
- Content library.
- Support export folder.
- Storefront theme or product export folder.
- Safe scratch folder.

Use narrow workspaces. Do not give every agent broad file access by default.

---

## 7. Missions

Choose **Quick Links → Open missions** or **Settings → Missions → Open Missions**.

Use missions when you need:

- Multiple agents.
- Repeatability.
- Timing or cadence.
- Acceptance criteria.
- Verification commands.
- A final report.
- Recovery evidence.

Basic mission flow:

1. Confirm the active agents.
2. Choose the mission preset or type.
3. Write a clear objective.
4. Set cadence, complexity, risk, and readiness.
5. Add proof criteria.
6. Deploy.
7. Watch Missions and Monitor.
8. Read the final report.

Useful mission presets:

| Preset | Use it for |
| --- | --- |
| Code Sweep | Code review, cleanup, regression checks, targeted repair. |
| Mission Plan | Scoping, ownership, milestones, risks. |
| Research Map | Evidence gathering, comparisons, unknowns. |
| Launch Push | Implementation, polish, verification, publication support. |
| Command Ops | Delegation, synthesis, blocker resolution. |

---

## 8. Scheduling

In **Monitor → Gateway → Schedules**, choose the trash icon beside a job, check the name and agent, then select **Delete schedule**. You can also delete paused jobs in **Settings → Automated jobs**. Pausing keeps the schedule for later. Deleting removes future runs. A run already in progress may continue.

Automnia leaves operating-system crontab entries read-only and protects its internal jobs.

| Cadence | Workflow |
| --- | --- |
| Every morning | Summarize overnight alerts, messages, orders, or repo changes. |
| Every Friday | Prepare plans, shopping lists, store promotions, or weekly reports. |
| Hourly | Watch inventory, product pages, support queues, or system status. |
| Watch style | Run when configured signals change. |
| Loop until stopped | Keep a monitor active while the operator is away. |

Example workflow:

```text
Every 2 hours, check inventory and new orders.
Flag low stock, delayed orders, and promotion opportunities.
Draft customer replies where needed.
Send a summary through the configured channel.
Wait for approval before changing discounts, orders, or outbound messages.
```

---

## 9. Monitor and recovery

Monitor is the truth window.

Use it to inspect:

- Gateway health.
- Running calls.
- Active sessions.
- Cron jobs.
- Plugin events.
- Channel traffic.
- Logs.
- Failures.
- Recovery actions.

Recovery order:

1. Wait for health polling.
2. Check active calls and mission history. If a run's outcome is unclear, inspect its session and report before retrying so work is not duplicated.
3. Use Clean Slate only for stale Monitor/runtime projection; it does not restore a lost response or credential.
4. Use Reset Gateway only when Gateway is unhealthy. Resetting Gateway interrupts runtime work.
5. Stop Gateway only when plugin or channel state needs a hard reset and active work has been reviewed.
6. Reopen the app if runtime cannot recover, then check Monitor before resubmitting work.
7. Retry a tiny direct prompt before relaunching a larger workflow.

During first setup or an OpenClaw upgrade, the Gateway may run startup migrations and restart several times. Automnia shows `Gateway: MIGRATING` in the top-right status area until health is confirmed; wait for it to return to `ON` before retrying work.

---

## 10. Plugins and channels

Plugins extend what agents can do.

| Plugin type | Enables |
| --- | --- |
| Provider plugins | Model access and routing. |
| Browser plugins | Page inspection and web workflows. |
| Memory plugins | Durable context and continuity. |
| Skill plugins | Procedures and specialized playbooks. |
| Channel plugins | Chat, SMS-style flows, team tools, webhooks, and compatible future channels. |
| Media tools | Supported image, video, audio, or multimodal generation flows. |
| Service plugins | Store systems, support tooling, internal APIs, publishing tools, automation CLIs. |

### Opening files with Mira

In Agent Chat, select a filename such as `report.html` to preview it. HTML previews block scripts and external resources. For interactive pages you trust, choose **Open on computer**. If a file is still being written, choose **Retry preview** once the agent finishes.

On a live call with sharing enabled, you can ask Mira to open a submitted file by name. If two files have the same name, specify the exact path. For a teammate’s output, use the absolute path the teammate verified.

### NOCA speed

Go to **Settings → Agent Behavior → Computer use** or search Settings for **NOCA speed**. The setting applies to all agents on this computer from the next action.

- **Standard** is the default. Use it for slow applications or remote desktops.
- **Fast** checks sooner for window focus, matching dialogs and page loads. It keeps the same permissions and verification steps. It does not shorten model generation time.

### Telegram commands

In a direct chat with your paired bot, type `/help` or `\help`. Use `/commands` to check which commands are available to your account. A backslash works for commands the bot receives as text. Telegram can filter plain messages in groups with privacy mode enabled. Use `/status@YourBot` there.

| Try | Result |
| --- | --- |
| `\whoami` | Check which sender the bot sees. |
| `\agents` | List available agents. |
| `\agent robin` | Select Robin for the current conversation if installed under that ID. |
| `@robin summarize the latest report` | Address one agent for a single request. |
| `\agents reset` | Restore the default agent for this topic. |
| `\status` | Check the current session. |

Use the exact ID from the roster. Command availability depends on channel settings, installed skills, and sender permissions. Adding a custom menu label alone does not implement a command. Forwarded messages and code examples are not converted into backslash commands.

### Gateway preferences

In reply settings, adjust the Telegram queue delay and how many characters or milliseconds to wait when combining nearby reply blocks. In memory settings, turn on experimental session transcript search only if you want past conversations included in recall. The selected memory provider must support it.

- Choose whether a model change applies to the current session, one agent or all agents. Set a separate reasoning level for delegated work on supported models.
- Enable block delivery for compatible channels and choose whether to send at a text or message boundary.
- Enable idle compaction and set the transcript size in bytes for a memory flush. Memory flushing must be enabled.
- Label scheduled results. With alerts enabled and a destination configured, set the consecutive failure count, cooldown in milliseconds and whether to include skipped runs.

Channel commands should stay short and easy to audit.

```text
status
@support summarize urgent customer messages
@store check orders and low inventory
@promo draft tomorrow's campaign plan
@stop stop active runs and return current evidence
```

Best practices:

- Use unique agent aliases.
- Test with `status` first.
- Watch Monitor for inbound and outbound events.
- Keep approval gates on for important actions.

---

## 11. Doctrine, skills, and memory

Doctrine tells an agent how to behave.

Use doctrine for:

- Identity.
- Tone.
- Rules.
- Tool policy.
- Mission playbooks.
- Memory notes.
- Verification standards.

Skills are reusable workflows, such as:

- Release review checklist.
- Store inventory check.
- Customer reply format.
- Promotional campaign routine.
- Research comparison method.
- Content launch checklist.
- Media prompt style guide.
- Support escalation policy.

---

## 12. Approval gates

Approval gates keep the operator in the loop before high-impact actions.

Use approvals before:

- Sending customer messages.
- Sending campaigns.
- Changing discounts.
- Changing orders.
- Publishing content.
- Modifying important files.
- Pushing code.
- Running risky external actions.

The goal is not to slow the app down. The goal is to let agents prepare useful work and let people approve consequential steps.

---

## 13. Useful workflows

### Customer service desk

- Reviews inbox or channel exports.
- Groups inquiries by urgency.
- Drafts replies.
- Flags refund, order, escalation, or support-risk cases.
- Waits for approval before outbound replies.

### Store command center

- Checks inventory, products, orders, discounts, and SEO data.
- Combines customer support, promotion planning, and store intelligence.
- Reports what changed on a cadence.
- Drafts next actions for approval.

### Content studio

- Plans scripts, hooks, titles, descriptions, thumbnails, and launch posts.
- Prepares creative media workflows when compatible tools are configured.
- Adapts content into platform-specific formats.
- Keeps approvals on before publishing.

### Code release crew

- Architect plans.
- Builder edits.
- Reviewer checks.
- Tester verifies.
- Commander summarizes.

---

## 14. Feedback and beta reports

[Open the feedback form](https://github.com/Automnia-AI-Nexus/Automnia-AI-Nexus/issues/new?template=beta_feedback.yml). Include the app version or commit, operating system, install method and the smallest set of steps that reproduces the problem. Describe what you expected, what happened and what **Monitor** showed.

Remove API keys, sign-in details, personal messages, prompts and private file paths before sharing screenshots or logs. For startup and recovery issues, see [desktop support](BETA_SUPPORT.md).

## 15. Troubleshooting

### Mira cannot start a call or reach a teammate

Check the [live call troubleshooting table](nuance-live.md#if-something-goes-wrong). Test a direct message in **Workspace** to distinguish a model issue from a call issue.

### Agent does not respond

Check model setup, provider availability, agent selection, active runs, denied tools, and Gateway health.

### Mission will not deploy

Check deployed agents, confirmed party, title, objective, model setup, and whether selected agents are already busy.

If Automnia says it could not save the mission recovery record, it did not start the agent work. Check Monitor and local storage health before trying again.

### Channel message does not arrive

Check channel plugin setup, Gateway health, Channel Activity, and target agent alias.

### Plugin needs setup

Open Plugins, complete setup, save, refresh, and confirm runtime state in Monitor.

### Attachments do not work

Check file size, file type, workspace access, and agent policy. Attachment-heavy prompts may need runtime-backed execution.

### Runtime looks stale

Use Monitor, inspect logs, use Clean Slate, then Reset Gateway only if needed.

---

## 16. Glossary

| Term | Meaning |
| --- | --- |
| Agent | A configured OpenClaw worker with identity, model, workspace, policy, memory, and tools. |
| Active Party | Agents currently deployed for party chat or mission work. |
| Agent Chat | The conversation view in Workspace. Some technical guides call it the Command Console. |
| Nuance | The live conversation service used by Mira. |
| Cursor Agent | A desktop popup for chat and optional live replies while the main window is hidden. |
| Mission | A structured objective with dispatch mode, timing, proof, and agent assignment. |
| Gateway | The OpenClaw background process that runs chat, sessions, plugins, channels, and runtime work. |
| Plugin | Runtime extension for providers, tools, channels, memory, browser automation, skills, or services. |
| Channel | Communication path through a compatible plugin or Gateway surface. |
| Approval gate | Human review point before an important action executes. |
| Cron mission | Scheduled work that runs on a cadence. |
| Clean Slate | Recovery action for stale UI/runtime state that preserves healthy active work where possible. |
