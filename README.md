<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="public/brand/automnia-ai-nexus-logo-transparent-cropped.png">
  <img src="docs/assets/readme/automnia-light.svg" width="388" alt="Automnia">
</picture>

# Automnia AI Nexus

**Talk to Mira, give each agent a job, and review their answers in Agent Chat.**

Automnia is a desktop app for coordinating AI agents on Windows, macOS, and Linux.

[Watch the 3:26 demo](https://automnia.app/#team-stories) · [Follow the steps](docs/nuance-live.md) · [User guide](docs/USER_GUIDE.md) · [Run from source](#run-automnia-from-source)

</div>

[![Mira and the team planning a design workshop](infra/gcloud/shopify-theme/assets/an-mira-poster.jpg)](https://automnia.app/#team-stories)

[Download the film](infra/gcloud/shopify-theme/assets/an-mira.mp4) · [Read the transcript](docs/mira-transcript.md) · [English captions](docs/assets/academy/mira.vtt)

## Can Mira save Friday’s workshop?

“Hey Mira, our venue just canceled. Ninety-three guests are coming tomorrow morning. Where do we start?”

The host gives Mira the assignments by voice and pastes three quotes into the live call. With 12 staff, 105 people need seats. Then the lowest qualifying quote changes.

| Moment | What to look for |
| --- | --- |
| 0:23 | Mira divides the work between Elena, Marcus and Sarah. |
| 1:30 | A $250 fee puts the Pier $100 over budget. |
| 1:46 | Two agents have deducted stage seats from every room. Correcting that assumption puts the Garden back in contention. |
| 2:19 | Sarah removes a request for guests to RSVP. |
| 2:48 | Six more guests would put the Garden one seat over capacity. |

[Try the spoken questions and written prompts](infra/gcloud/shopify-theme/assets/an-mira-workshop.txt) · [See the replies and corrections](docs/nuance-live.md#build-the-team)

The film combines two recorded Nuance calls and Agent Chat with a generated host voice. The workshop is fictional. Nothing was booked or sent.

## Agent Chat

![Marcus revises the recommendation after the stage correction and calculates five spare seats and $50 left](docs/assets/readme/automnia-agent-chat.png)

Select an agent to continue a conversation. Expand a step to inspect the command or output behind an answer. A yellow **Attention** label marks a step worth checking. Use **Teamwork** to send a brief to multiple agents from chat.

## What you can do

| Capability | How it works |
| --- | --- |
| **Call Mira** | Speak or type, limit assignments to one agent or the team, and review replies during a live Nuance session. |
| **Work from the pointer** | Open Cursor Agent while Automnia is hidden. Review selected text and files before sending a message or starting a call. |
| **Build your team** | Create a general agent, purpose-built specialists, or both. Set each agent’s identity, instructions, workspace, model route, and tools. |
| **Direct missions** | Break a larger objective into assigned work, acceptance criteria, schedules, and recovery steps. Run now, later, or on a recurring cadence. |
| **Connect your stack** | Extend agents with configured providers, skills, plugins, browser and filesystem tools, and compatible messaging channels. |
| **Stay in the loop** | Chat directly with an agent, watch activity in Monitor, and use review rules for actions that need your attention. |
| **Recover with context** | Inspect Gateway health, sessions, logs, scheduled jobs, errors, and recovery status in one workspace. |

## Getting started

1. Open **Recruit** to create an agent. Use a regular agent for text chat or the **Nuance Labs** template for Mira.
2. In **Workspace**, select the agent and try a small task with sample data. For the workshop example, follow the [Mira walkthrough](docs/nuance-live.md).
3. Open **Monitor** to check ongoing work. Use **Quick Links → Open missions** when a task needs a saved plan and an active party.

The desktop app and control plane run locally. Hosted models, Nuance calls and connected services can send data off the device. Check [data handling](DATA_HANDLING.md) before sharing a workspace.

This guide follows the source branch. See the [changelog](CHANGELOG.md) for features included in each packaged release.

## Explore the workspace

The desktop screenshots show an example workspace with sample agents and data. Select an image for a closer look.

| Account sign-in | Agent calendar |
| --- | --- |
| [![Sign in with Google or a purchase email](docs/assets/readme/automnia-sign-in.png)](docs/assets/readme/automnia-sign-in.png) | [![Agent calendar with scheduled morning tasks](docs/assets/readme/automnia-calendar.png)](docs/assets/readme/automnia-calendar.png) |
| **Mira in the Agent Registry** | **Live team activity** |
| [![Live call settings](docs/assets/academy/mira.png)](docs/assets/academy/mira.png) | [![Three assignments in progress](docs/assets/academy/teamwork.png)](docs/assets/academy/teamwork.png) |
| **Monitor** | **Plugins** |
| [![Monitor with channel messages and schedules](docs/assets/readme/automnia-monitor.png)](docs/assets/readme/automnia-monitor.png) | [![Manage browser, Telegram and OpenAI plugins](docs/assets/readme/automnia-plugins.png)](docs/assets/readme/automnia-plugins.png) |

### Running alongside OpenClaw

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

## How it fits together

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

## Release validation

Run `npm run release:validate` to check a packaged release candidate, including its `distribution-signing.json` evidence when platform signing is required. When checksum-evidence signing is enabled, `npm run release:sign` can use `AUTOMNIA_RELEASE_SIGNING_PRIVATE_KEY_FILE` for the signing key. Public release signing rules and the version-specific unsigned exceptions are documented in [Release Governance](docs/RELEASE_GOVERNANCE.md).

Tagged customer releases ordinarily require Windows Authenticode and macOS Developer ID plus Apple notarization credentials. For platform signing, notarization, updater manifests and version-specific exceptions, consult the [release rules](docs/RELEASE_GOVERNANCE.md) before tagging a build.

The guarded exceptions for v1.0.28, v1.0.29, v1.0.30, v1.0.31 and v1.0.32 use their matching version variables through AUTOMNIA_ALLOW_UNSIGNED_V1_0_32. The v1.0.34 exception uses AUTOMNIA_ALLOW_UNSIGNED_V1_0_34. In all cases updater manifests remain signed.

## Documentation

| If you want to… | Start here |
| --- | --- |
| Orchestrate a team with Mira | [Tutorial and example prompts](docs/nuance-live.md) |
| Learn the main workflows | [User Guide](docs/USER_GUIDE.md) |
| Design agents and missions | [Assistant Operations Manual](docs/AUTOMNIA_ASSISTANT_OPERATIONS_MANUAL.md) |
| Browse the interface | [UI Reference](docs/AUTOMNIA_UI_REFERENCE.md) |
| Get help or send feedback | [Support Guide](docs/BETA_SUPPORT.md) |
| Check platform requirements | [Installer Support](docs/INSTALLER_SUPPORT.md) |
| Read version history | [Changelog](CHANGELOG.md) |
| Understand local and provider data boundaries | [Data Handling](DATA_HANDLING.md) |
| Report a security issue | [Security](SECURITY.md) |
| Review CI and release evidence | [CI Evidence](docs/CI_EVIDENCE.md) |
| Understand release controls | [Release Governance](docs/RELEASE_GOVERNANCE.md) |
| Deploy or migrate Automnia Cloud | [Google Cloud deployment package](infra/gcloud/README.md) |

<div align="center">

[Automnia](https://automnia.app/) · [Setup guides](docs/AGENT_SETUP_GUIDES.md) · [Support](docs/BETA_SUPPORT.md)

</div>
