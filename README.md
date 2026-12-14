<div align="center">

<img src="public/brand/automnia-ai-nexus-logo-transparent-cropped.png" alt="Automnia AI Nexus" width="560" />

# Automnia AI Nexus

**Recruit a team of agents and give each one a job.**

[Run from source](#run-automnia-from-source) · [Explore the workspace](#explore-the-workspace) · [User guide](docs/USER_GUIDE.md) · [Support](docs/BETA_SUPPORT.md)

</div>

![Agent Registry with Mira, Iris and Leo in the active party and Finn available to deploy](docs/assets/readme/automnia-registry.png)

## Open a store with a morning plan

Imagine a weekend sale starts in two hours. You need to know which products you can promote, which orders need attention and what to tell customers. Give three agents the same deadline and different responsibilities.

| Agent | Assignment | What you review |
| --- | --- | --- |
| **Mira** | Compare yesterday’s orders with available stock and incoming deliveries. | Products at risk of selling out, reorder quantities and the dates you need them. |
| **Leo** | Find overdue shipments for repeat buyers and check the latest carrier updates. | A prioritized list of orders with a draft reply for each customer. |
| **Iris** | Use Mira’s stock report to prepare a weekend campaign. | Two emails featuring available products, with subject lines and links to check. |

Start with read access to sample exports. Schedule Mira’s stock check for 7 a.m. on weekdays in **Monitor → Calendar**. Keep sending messages and placing orders subject to review.

The desktop app and control plane run locally. Agents can use local or hosted model routes and connected services; what leaves the machine depends on the providers and integrations you configure. See [Data Handling](DATA_HANDLING.md).

## What you can do

| Capability | How it works |
| --- | --- |
| **Build your team** | Create a general agent, purpose-built specialists, or both. Set each agent’s identity, instructions, workspace, model route, and tools. |
| **Direct missions** | Break a larger objective into assigned work, acceptance criteria, schedules, and recovery steps. Run now, later, or on a recurring cadence. |
| **Connect your stack** | Extend agents with configured providers, skills, plugins, browser and filesystem tools, and compatible messaging channels. |
| **Stay in the loop** | Chat directly with an agent, watch activity in Monitor, and use review rules for actions that need your attention. |
| **Recover with context** | Inspect Gateway health, sessions, logs, scheduled jobs, errors, and recovery status in one workspace. |

## What’s new in 1.0.32

**A more polished workspace, with stronger Agent Chat and Gateway reliability.**

- Refine Agent Chat, recruit, settings, navigation, and shared controls with clearer spacing and more accessible feedback.
- Search and review conversations more easily, and navigate large model catalogs without losing responsive performance.
- Preserve agent work through Gateway startup and recovery while improving provider and Telegram routing.
- Use the private installer link in your welcome email to download the build available for your account.

See the complete [1.0.32 changelog](CHANGELOG.md#1032---2026-12-04).

## Explore the workspace

The desktop screenshots show an example workspace with sample agents and data. Select an image for a closer look.

| Account sign-in | Agent calendar |
| --- | --- |
| [![Sign in with Google or a purchase email](docs/assets/readme/automnia-sign-in.png)](docs/assets/readme/automnia-sign-in.png) | [![Agent calendar with scheduled morning tasks](docs/assets/readme/automnia-calendar.png)](docs/assets/readme/automnia-calendar.png) |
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
git clone https://github.com/hotboysupreme12-hash/Automnia-AI-Nexus.git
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

Tagged customer releases ordinarily require Windows Authenticode and macOS Developer ID plus Apple notarization credentials. The guarded unsigned installer exceptions for v1.0.28, v1.0.29, v1.0.30, v1.0.31, and v1.0.32 require their matching repository variables, `AUTOMNIA_ALLOW_UNSIGNED_V1_0_28=true`, `AUTOMNIA_ALLOW_UNSIGNED_V1_0_29=true`, `AUTOMNIA_ALLOW_UNSIGNED_V1_0_30=true`, `AUTOMNIA_ALLOW_UNSIGNED_V1_0_31=true`, and `AUTOMNIA_ALLOW_UNSIGNED_V1_0_32=true`, and apply only to those tags. Both updater manifests remain signed; later releases require platform signing.

## Documentation

| If you want to… | Start here |
| --- | --- |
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

**Automnia AI Nexus** · Build the team. Direct the work. See what happened.

</div>
