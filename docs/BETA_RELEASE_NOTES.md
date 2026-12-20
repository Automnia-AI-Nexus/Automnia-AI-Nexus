# Automnia desktop release notes

Use the [changelog](../CHANGELOG.md) to match a feature to your installed version. The [installer guide](INSTALLER_SUPPORT.md) lists platform requirements.

## Current source branch

- **Mira and Nuance** give you a live conversation with typed or spoken requests. Choose which agents can help and review what comes back into the call. [Watch the workshop](https://automnia.app/#team-stories) or [try the same brief](nuance-live.md).
- **Agent Chat** opens in **Workspace**. Inspect a step marked **Attention** and continue the conversation with the agent that did the work.
- **Cursor Agent** offers quick access while the app is hidden. Choose the pointer’s agent and reply mode in **Settings**.
- **Recruit** includes a portrait for Mira. A custom upload still takes precedence.

## Packaged release 1.0.33

The December 17 release includes runtime scheduling and recovery improvements, bundled tool discovery fixes and clearer account allowances. See the [release entry](../CHANGELOG.md#1033---2026-12-17) for details. The source branch can include features added since that build.

## Before you install

- Back up important local Automnia AI and OpenClaw state before testing an upgrade.
- Use test accounts when exploring new providers, plugins, or channels.
- Keep local control surfaces on loopback addresses.
- Review provider, plugin, channel, and workspace permissions before connecting them.

## Recovery path

1. Open Monitor and wait for health polling.
2. Check active calls, cron jobs, channel activity, sessions, and recent logs.
3. If work is active, stop it or let it finish before resetting Gateway.
4. Use Clean Slate for stale monitor or runtime projection state.
5. Use Reset Gateway when Gateway is unhealthy or disconnected.
6. Use Stop Gateway, close Automnia AI, and reopen it if plugin or channel state remains stale.
7. Reconnect expired provider or plugin access.
8. Send a small message in Agent Chat before retrying a mission or channel workflow.

## Feedback

When reporting feedback, include the app version or commit, build target, operating system, install type, steps, expected behavior, actual behavior, Gateway state, and a redacted log excerpt when useful.

[Open the feedback form](https://github.com/Automnia-AI-Nexus/Automnia-AI-Nexus/issues/new?template=beta_feedback.yml) · [Read the support guide](BETA_SUPPORT.md)
