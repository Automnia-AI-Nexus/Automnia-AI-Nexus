<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/Automnia-AI-Nexus/Automnia-AI-Nexus/main/public/brand/automnia-ai-nexus-logo-transparent-cropped.png">
  <img src="https://raw.githubusercontent.com/Automnia-AI-Nexus/Automnia-AI-Nexus/main/docs/assets/readme/automnia-light.svg" width="388" alt="Automnia">
</picture>

# Automnia AI Nexus

**AI employees, on your schedule.**

Give each agent a job, a personality, and the tools to do the work. Schedule the routine, bring the team together for decisions, and review what happened from your desktop.

**[Download Automnia](https://automnia.app/pages/downloads)** · [View plans](https://automnia.app/#automnia-pricing) · [Watch the 3-minute demo](https://automnia.app/#team-stories) · [Run from source](#run-automnia-from-source)

Windows · macOS · Linux

</div>

![Agent Registry showing four specialists and three selected for the active team](https://raw.githubusercontent.com/Automnia-AI-Nexus/Automnia-AI-Nexus/main/docs/assets/readme/automnia-registry.png)

## What would you like ready by 9 AM?

Imagine opening your laptop to a short list of orders that need attention. Two are late. One customer has already written in. A reply is ready for you to review.

Here’s how you could set up that morning routine in Automnia with access to your order and support data.

| When | AI employee | Assignment |
| --- | --- | --- |
| 8:00 AM weekdays | Operations analyst | Check open orders against promised ship dates. List overdue orders with links to the records. |
| 8:30 AM weekdays | Support specialist | Match overdue orders to open tickets. Draft a reply for each customer who has written in. |
| 9:00 AM weekdays | Team lead | Summarize the exceptions, link the drafts, and flag any decision that needs a person. |
| Friday afternoon | Operations analyst | Group the week’s delays by cause and identify the most frequent one. |

Give the team a shared place to save its work. Ask each agent to check that today’s inputs are available before proceeding. Keep sending messages and issuing refunds behind approval.

## Try your first assignment

1. [Download the desktop app](https://automnia.app/pages/downloads) and sign in with the email linked to your purchase. Check [platform requirements](docs/INSTALLER_SUPPORT.md) for your machine.
2. Open **Recruit**, pick a template, and name your agent. Review its model and workspace. This example needs no store connection or computer access.
3. Select the agent in **Workspace → Agent Chat** and paste the brief below.

> It’s Wednesday morning. Order 104 was due to ship Monday and is still open. Order 105 shipped Tuesday. Order 106 is due Friday. Only the customer for 104 has emailed us. Give me a one-line exception report and draft a reply. Don’t promise a new date or send anything.

**Check the result.** Only order 104 should appear. If the reply invents a shipping date, correct it in chat and add the rule to the agent’s standing instructions.

## Put recurring work on the calendar

![Agent Calendar with scheduled morning briefings](https://raw.githubusercontent.com/Automnia-AI-Nexus/Automnia-AI-Nexus/main/docs/assets/readme/automnia-calendar.png)

Start with a task that worked in chat. Open **Quick Links → Open missions**, select the agents for your **Active Party**, and describe what counts as done. Run the mission once with real inputs before setting it to repeat.

- **Run once** for a launch checklist or a report due later today.
- **Repeat** every hour, each morning, or on Fridays for work that follows a timetable.
- **Watch** a configured signal for changes, or **loop** until you stop the task.

Keep the host awake and the local Gateway running for scheduled work. In **Monitor → Gateway → Schedules**, pause a job to keep its settings for later. Deleting a schedule removes future runs. Work already underway may continue.

[Scheduling guide](docs/USER_GUIDE.md#8-scheduling) · [Mission planning](docs/USER_GUIDE.md#7-missions)

## Install an agent from a file

Open **Recruit → Import .agent** to load a specialist with a personality, starting memory, tool guidance, and skills. Review the instructions and permissions before choosing **Install agent**. Each import gets its own workspace.

[Try Robin and two briefing skills](docs/examples/briefing.agent) · [Install or publish an agent](docs/AGENT_FILES.md)

## Give each employee a working style

A support writer and a reviewer can read the same ticket and have different jobs. Ask the writer to sound warm and keep replies under 80 words. Tell the reviewer to challenge every date, price, and promise against the order record.

| Configure | What you decide |
| --- | --- |
| **Identity** | Choose a name, avatar, class, role, level, behavior profile, and personality depth. |
| **Doctrine** | Write the standing instructions that shape decisions, tone, and escalation. |
| **Workspace** | Choose the files each agent can work with and where it should leave results. |
| **Model and skills** | Select a model route and add reusable skills for the job. Configure memory for continuity across sessions. |
| **Permissions** | Grant tools individually and set review rules for sensitive actions. |

[Agent setup guides](docs/AGENT_SETUP_GUIDES.md) · [Skills and memory](docs/USER_GUIDE.md#11-doctrine-skills-and-memory) · [Approval gates](docs/USER_GUIDE.md#12-approval-gates)

## Work together in the background

Use **Teamwork** in Agent Chat to send a brief to several specialists. An agent can also delegate a smaller task to a background agent in its own session and receive the result for review. Keep working while those assignments run.

| Teamwork | Monitor |
| --- | --- |
| ![Three team assignments in progress](https://raw.githubusercontent.com/Automnia-AI-Nexus/Automnia-AI-Nexus/main/docs/assets/academy/teamwork.png) | ![Channel traffic and scheduled jobs side by side](https://raw.githubusercontent.com/Automnia-AI-Nexus/Automnia-AI-Nexus/main/docs/assets/readme/automnia-monitor.png) |

Open **Monitor** to check sessions, logs, and Gateway health. In chat, expand a step marked **Attention** to inspect the command or output. Bookmark the conversation to pick it up later.

### Live orchestration with Mira

When plans change mid-task, call Mira in **Nuance**. Speak or type a correction, choose who can receive assignments, and follow the replies in Agent Chat.

In the workshop demo, a team needs seats for 105 people. Two agents subtract stage seating from every venue. One correction changes which room fits the budget.

[![Marcus revises the venue recommendation after a correction, leaving five spare seats and $50 in the budget](https://raw.githubusercontent.com/Automnia-AI-Nexus/Automnia-AI-Nexus/main/docs/assets/readme/automnia-agent-chat.png)](https://automnia.app/#team-stories)

[Watch the demo · 3:26](https://automnia.app/#team-stories) · [Try the prompts](docs/nuance-live.md) · [Transcript](docs/mira-transcript.md) · [Captions](docs/assets/academy/mira.vtt)

*The demo combines two recorded calls and Agent Chat with a generated host voice. The workshop is fictional. Nothing was booked or sent.*

## Use your computer without leaving your work

**Cursor Agent** brings a teammate to your pointer. Enable it in Settings, hide the main window, and hold the left mouse button for three seconds. Review the selected text, images, or files before sharing them.

**Desktop command bar** lets you type or dictate while Automnia is minimized. When the bar says **Steer**, send a correction to the response in progress. If the agent has several chats running, choose the right one in Agent Chat.

**NVIDIA NOCA** adds optional computer, browser, and terminal controls to your agent’s existing model. Install NOCA and select it under **Agent Settings → Permissions → Computer use**. Try this in a blank test document first.

> Find the blank document, type “Hello from Automnia”, read it back, and stop NOCA. Leave the document unsaved.

Only one NOCA session can control the desktop at a time. Desktop control requires an interactive session on Windows x64, X11 on Linux, or macOS 14+ on Apple silicon with the required permissions. The separate browser keeps a persistent profile per agent.

[Computer use setup](docs/AGENT_SETUP_GUIDES.md#nvidia-noca) · [Desktop command bar](docs/AGENT_SETUP_GUIDES.md#desktop-command-bar) · [Controller behavior and security](docs/NOCA_RELIABILITY.md)

## Connect your tools

![Plugin library showing Browser, Telegram, and OpenAI](https://raw.githubusercontent.com/Automnia-AI-Nexus/Automnia-AI-Nexus/main/docs/assets/readme/automnia-plugins.png)

Choose a provider, enable the plugins your team needs, and connect a messaging channel such as Telegram. Test a direct conversation with each agent before routing channel messages or scheduled work to it.

The desktop app and control plane run locally. Hosted models, live calls, and connected services can send data off your device. Review [data handling](DATA_HANDLING.md) before sharing a workspace or granting access to accounts.

## Run Automnia from source

Use Node.js 24 or a supported version from 22.19 onward. You’ll also need npm and Git.

```bash
git clone https://github.com/Automnia-AI-Nexus/Automnia-AI-Nexus.git
cd Automnia-AI-Nexus
npm ci
npm run prepare:openclaw-vendor
npm run desktop
```

For the live development server, use the following command.

```bash
npm run dev
```

Packaged desktop targets include Windows x64, Intel and Apple silicon macOS, and Linux x86_64. Read [Installer Support](docs/INSTALLER_SUPPORT.md) for operating-system minimums, architecture details, and release caveats.

This README follows the source branch. Check the [changelog](CHANGELOG.md) for features in your installed release.

<details>
<summary><strong>Running alongside OpenClaw and restoring Telegram</strong></summary>

This source build keeps Automnia’s configuration, credentials, sessions, workspace and local ledger under `~/.automnia-control-center/runtime-state`. On Windows, look in `%USERPROFILE%\.automnia-control-center\runtime-state`. The managed Gateway uses port `19789` and the browser relay uses `19792`.

An existing `~/.openclaw` profile stays separate. Automnia does not import, move or delete that profile on startup. If you used a build that shared it, the new workspace starts empty. Keep your original profile and reconnect your accounts in Automnia. Sign out to close the managed Gateway. Signing in with an eligible account refreshes its model route.

To use another location, set `AUTOMNIA_STATE_DIR` to a dedicated directory outside the OpenClaw profile. If another service already uses the port, choose a free `AUTOMNIA_GATEWAY_PORT` with the port three numbers above it also available. See [the isolation checks](scripts/smoke-managed-state.cjs).

#### Restore Telegram from a previous Automnia profile

If you used Telegram before the desktop profiles were separated, stop the previous bot poller first. Start Automnia once to initialize the managed profile. From a prepared source checkout in PowerShell, run this command only for a trusted profile you control.

```powershell
npm run telegram:restore -- --from "$HOME\.openclaw"
```

This one-time command restores Telegram bot credentials, access settings, approved senders, Telegram command owners and agent bindings. It preserves managed agents and creates missing bound identities with the managed workspace and default model. It leaves session history, tool grants and provider credentials in the previous profile. It requires an enabled Telegram channel with agent bindings and local tokens. It refuses to overwrite existing managed Telegram settings or credential files, validates the proposed configuration with the bundled OpenClaw CLI and saves a local configuration backup before activation.

Check each account in Automnia after the Gateway reloads. Telegram may deliver pending messages immediately. Running both profiles with the same polling bots can interrupt delivery.

</details>

<details>
<summary><strong>Architecture</strong></summary>

```mermaid
flowchart TD
    Operator[Operator] --> App[Automnia desktop app]
    App --> UI[Agents, missions, Monitor, plugins]
    UI --> API[Local control plane]
    API --> Services[Agent, mission, provider, plugin services]
    Services --> State[Local app state and workspaces]
    Services --> Gateway[OpenClaw Gateway]
    Gateway --> Models[Configured model providers]
    Gateway --> Tools[Tools, skills, and plugins]
    Gateway --> Channels[Compatible channels]
    Services --> Monitor[Runtime status and activity]
    Services --> Review{Review required?}
    Review --> Operator
```

</details>

<details>
<summary><strong>Release validation</strong></summary>

Tagged customer releases ordinarily require Windows Authenticode and macOS Developer ID plus Apple notarization credentials. The historical exceptions for v1.0.28, v1.0.29, v1.0.30, v1.0.31 and v1.0.32 each require a matching version flag, such as `AUTOMNIA_ALLOW_UNSIGNED_V1_0_32`. Even under those exceptions, updater manifests remain signed.

Run `npm run release:validate` to check a packaged release candidate, including its `distribution-signing.json` evidence when platform signing is required. When checksum-evidence signing is enabled, `npm run release:sign` can use `AUTOMNIA_RELEASE_SIGNING_PRIVATE_KEY_FILE` for the signing key. Public release signing rules and the version-specific unsigned exceptions are documented in [Release Governance](docs/RELEASE_GOVERNANCE.md).

</details>

## Documentation

[User guide](docs/USER_GUIDE.md) · [UI reference](docs/AUTOMNIA_UI_REFERENCE.md) · [Operations manual](docs/AUTOMNIA_ASSISTANT_OPERATIONS_MANUAL.md) · [Support](docs/BETA_SUPPORT.md)

[Security](SECURITY.md) · [CI evidence](docs/CI_EVIDENCE.md) · [Release governance](docs/RELEASE_GOVERNANCE.md) · [Cloud deployment](infra/gcloud/README.md)

<div align="center">

**[Download Automnia](https://automnia.app/pages/downloads)** · [Explore plans](https://automnia.app/#automnia-pricing)

</div>
