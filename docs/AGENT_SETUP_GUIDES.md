# Automnia Agent Setup and Navigation Guides

Use these guides to create your first agent, connect a service or test an existing setup. For a complete walkthrough, [watch Mira coordinate three agents](nuance-live.md). For the full list of editor controls, see the [operations manual](AUTOMNIA_ASSISTANT_OPERATIONS_MANUAL.md).

## 1. Find the right Automnia control

The fixed left navigation rail is the starting point for every workflow:

| Left-rail control | Use it for |
| --- | --- |
| **Recruit** | Create a new agent from a template or blank defaults. |
| **Workspace** | Open Agent Chat and review the original messages and replies. |
| **Agents** | Select, deploy and edit agents. Open **Chat** for a quick message or **Live** for a Nuance call. |
| **Monitor** | See Gateway health, logs, sessions, channel activity, active work, and recovery controls. |
| **Plugins** | Install, start, stop, configure, inspect, refresh, and update plugins. |
| **Settings** (bottom utility navigation) | Account, AI service, appearance, agent chat layout, agent defaults, voice, and recovery preferences. |
| **Help** (bottom utility navigation) | Ask Automnia Assistant for product guidance. |

For missions, choose **Quick Links → Open missions**.

The top-right workspace chips summarize **Agents**, **In Party**, **Running**,
**Gateway**, **Cron**, and **Results**. `Gateway: ON` is the ready state. If it
says `MIGRATING`, keep Automnia open and wait; do not start a second gateway or
delete state files. If it says `OFF`, use **Monitor** before retrying a large
task.

## 2. Ask an agent to check the setup

Open **Workspace**, choose the configured agent and describe the desired result. Start with a small read-only check. Ask which steps it can complete with existing permissions and which require a sign-in or approval.

> Check whether this agent can draft replies to support requests. Inspect the configured model and email integration. Don’t change settings or send messages. Show me what’s ready and the next step.

Use the relevant service guide below for any remaining account setup. Check the result with a sample task before enabling recurring work.

### Where to enter credentials

Enter credentials in the matching setup form, such as **Provider connection**, **Plugins → Setup** or the **Nuance API key** field. Keep secrets out of Help, Agent Chat, instructions and attachments. Complete account consent in the provider’s sign-in window, then return to Automnia and run a small test.

If you still need your first agent, skip to [create and configure an agent](#4-create-and-configure-an-agent).

## 3. Give an agent a task

Open **Workspace** for Agent Chat. Older technical documents call this the Command Console. To keep drafts, use **Settings → Workspace → Agent Chat → Remember unfinished messages**.

1. Select the agent in the profile strip. In **Agents**, **Deploy** adds a party member. Double-clicking opens quick controls.
2. Check the recipients above the transcript. Remove an unwanted recipient with the chip’s × button.
3. Type a clear task in the message field and use the send
   arrow or `Enter`. Use `Shift+Enter` for a line break. The `+` control attaches
   an allowed file and the microphone control dictates a prompt.
4. Read streamed progress and the final response. Use **Stop** only to cancel
   currently running turns. A `Gateway` or stream warning should be checked in
   **Monitor** before repeatedly retrying.

For a larger task, describe the result you need and any actions that require your review. Try this read-only check.

```text
Set up a safe email-triage workflow for this agent. First inspect which Google
Workspace/Gog capabilities are ready. Do not send, archive, delete, or label
mail. Report the exact remaining setup step, then give me a test plan.
```

For work that may lead to a public post, ask for a draft and state which actions to avoid.

```text
Research and draft three YouTube video concepts from the last 10 videos on this
channel. Do not log in, upload, publish, comment, or change channel settings.
Return sources and a draft for my approval.
```

## 4. Create and configure an agent

### Set up Mira for voice and video

1. In the desktop app, choose **Recruit**, find **Nuance Labs** and select **Mira**. Use **Get an API key** and paste the key into the Nuance field. Choose a style and expression and review the live instructions.
2. Keep the included portrait or upload a different one. Allow only the devices you plan to use. Create the agent.
3. Open **Agents → Live** and select **Chat only** under **Mode** for a conversation, or choose **All agents** to include teammates. Review **Access** and **Sharing**. Type a question and use **Call & send**.
4. After the reply, choose **End call**. In **Workspace**, check the original assignment and reply for each teammate. For account and microphone troubleshooting, see the [Mira guide](nuance-live.md).

### Create a regular agent

1. Click **Recruit** in the left rail.
2. In **New Agent**, use **Template** to search or browse an agency template,
   or choose **Blank recruit defaults**. A template prepares a role, tool
   access, and starter markdown; review it before creating.
3. Under **Basics**, enter **Name** and **Agent ID**. Agent IDs are lowercase
   hyphenated identifiers, for example `gmail-ops`.
4. Under **Style**, choose a behavior profile: **Executor**, **Architect**,
   **Auditor**, **Researcher**, or **Hybrid**. Then review **Class**, **Role**,
   **Level**, and the persona-detail slider.
5. In **Runtime lane**, choose a **Model**. If its provider shows `auth
   required`, click **Connect** and complete that provider’s secure flow. Set a
   narrow **Workspace** when the agent needs files.
6. In **Capabilities and party**, enable only the needed capabilities and
   choose **Add to active party** only when the agent should join the current
   team.
7. Review the **Markdown files** panel. It contains the durable agent context
   files such as `IDENTITY.md`, `SOUL.md`, `TOOLS.md`, and `MISSION_PROMPT.md`.
   Edit them only when their instructions should persist for future work.
8. Click **Create Agent**. Then select the new card in **Agents** and send a
   small direct Command Console test before assigning a mission. That verified
   agent becomes the primary setup lead for later models, plugins, skills,
   chats, channels, and workflows.

### Tune it after creation

1. Open **Agents**, find the card, and click **Edit**. Right-clicking the card
   also opens the same editor.
2. The Agent Editor tabs are **Profile**, **Model**, **Heartbeat scheduler**,
   **Permissions**, **Workspace**, **Skills**, and **Agent files**. Changes
   save automatically. Use **Done** to close after pending saves finish.
3. Use **Model** for primary/fallback models, reasoning, and work timeout.
4. Use **Permissions** to choose command approvals, browser and computer
   access, and individual tools. Give each agent only the access it needs.
5. Use **Skills** to search the shared skill library or ClawHub, install a
   reviewed skill, and check the box that enables it for this agent.
6. Use **Agent files** for the markdown resource files that shape recurring
   behavior. Put stable role and safety rules here, not in one-off prompts.

### Give an agent its own browser or desktop control

Open **Agents → Edit → Permissions → Device access**. Wait for the save to finish.
The choices apply to new turns, including scheduled jobs assigned to this
agent. A change does not stop a running job.

- **Browser control → Built-in browser** gives the agent a dedicated OpenClaw browser profile with
  its own site data. For a site that needs a login, select **Show browser
  window for sign-in** before launching it. Ask the agent to open the site and
  wait. Sign in yourself, then ask the agent to verify the account name.
  Clear the window option for future background launches. If the browser is
  already running, finish current work and have the agent stop its managed
  browser before starting it again. Turning off Browser use keeps site data.
- **Computer use** lets a trusted agent see and operate the shared desktop.
  **Off** disables both desktop tools for this agent. **Built-in controller**
  uses OpenClaw's CUA driver. On macOS it requires a connected CUA endpoint.
  **NVIDIA NOCA** is available on supported Windows, Linux and macOS hosts.
  Screen captures and app contents can go to the selected provider. Keep the
  desktop available, avoid overlapping desktop jobs, and stop the agent
  before entering credentials.

#### Desktop command bar

In **Settings → Agent Behavior → Computer use**, select an agent and enable
**Show when minimized**. Minimize the workspace or hide it in the tray. The
command bar appears at the top of that display and follows the workspace theme.
Choose an agent separately from Cursor Agent. Selecting a recipient does not
give it any extra tools.

- Press Enter or the up arrow to start a chat. When the placeholder says
  **Steer**, a follow-up goes to that active response. If several chats are
  running for that agent, choose one in Agent Chat.
- Tap the microphone, speak, then tap it again or wait for your configured
  pause. Voice uses the selected local or online transcription settings.
  Turn off **Send after speaking** to review the text first. Escape cancels
  recording or clears a draft. Restoring the workspace ends recording.
- Press the square to request cancellation of the current chat. It cannot
  undo actions already dispatched. Click the status below the bar to return
  to the conversation. Check the chat if delivery was uncertain.
- Changing agents resets the bar. It leaves already submitted work running
  with its original agent.

#### NVIDIA NOCA

Open **Settings → Agent Behavior → Computer use** on the machine running
Automnia. The controller is an optional download shared by agents on this
user account. Check the desktop requirements before enabling an agent.

| Desktop | Requirements | Default controller folder |
| --- | --- | --- |
| Windows x64 | Unlocked interactive session. Elevated apps and secure prompts may block input. | `%LOCALAPPDATA%\Automnia\NOCA\0.0.2` |
| Linux x64 or ARM64 | X11 session with a window manager and OpenSSL. Use a desktop D-Bus session and AT-SPI for accessibility. Sign into Xorg if using Wayland. | `~/.local/share/automnia/noca/0.0.2` or under `$XDG_DATA_HOME` |
| macOS 14+ on Apple Silicon | Use the ARM64 app in an unlocked desktop session. Grant Screen Recording and Accessibility for `computer_controller` in System Settings → Privacy & Security. Use Command-Shift-G in the file picker to enter the folder. | `~/Library/Application Support/Automnia/NOCA/0.0.2` |

1. Select **Install NOCA**. Automnia verifies the [NVIDIA v0.0.2 release](https://github.com/NVIDIA/NOCA/releases/tag/v0.0.2)
   and installs desktop, browser and terminal controllers plus notices. Installation grants
   no agent access. **Test desktop** checks readiness without requesting a
   screenshot or sending input. After changing OS permissions, run it again.
2. In **Agent Settings → Permissions → Computer use**, choose **NVIDIA NOCA**
   for a trusted agent. The agent uses its existing
   tool-calling model. Use a vision model for screenshots. A text model can
   work with accessible controls in apps that expose accessibility data.
3. Open a blank test document and try “Use NOCA to find the blank document.
   Type 'Hello from Automnia', read it back and stop NOCA. Leave it unsaved.”
   Select **Off** to revoke access. Once all grants are off, **Uninstall** in
   Settings removes the controllers and notices. Browser profiles remain on disk. If the Gateway requests a restart after
   installation, let active jobs finish and use **Monitor → Restart Gateway**.

The [standalone computer controller](https://github.com/NVIDIA/NOCA/blob/v0.0.2/controllers/computer_controller/README.md)
runs on the interactive desktop with your user permissions. It does not
create a VM, start a terminal service, or require an NVIDIA model key.
Automnia checks the executable before launch, uses authenticated HTTPS on
loopback and releases the controller on stop, revocation, session end
or 90 seconds of inactivity.
For an older desktop-only installation, click **Add browser and terminal**.
Choose each service separately under **Agent Settings → Permissions**.

- **Browser control → NVIDIA Browser** opens a dedicated headless Chrome,
  Chromium or Windows Edge profile for the agent. This is the preferred tool
  for navigation, tabs, form entry, reading pages and checking downloads.
  Select **Built-in browser** for interactive sign-in or a custom network policy.
  Keep desktop control off when the agent only needs the browser.
- **NVIDIA Terminal** uses PowerShell on Windows and Bash on macOS or Linux.
  It starts in the agent workspace with your user account’s permissions.
  It requires unrestricted Gateway execution. Restricted commands and
  interactive processes use the usual OpenClaw approval and execution tools.
- The packaged browser and terminal controllers require free ports 8001
  and 8002 respectively. They listen on all interfaces with authenticated
  HTTPS. On Windows, decline the firewall prompt to keep inbound network access blocked.
  Automnia connects locally and reuses the same verified installation. Each service supports
  one owner at a time and releases its session after 90 seconds idle.

For window discovery the agent can pass a title query and options such as
`{"wait_ms":3000,"focused":true}` to wait for a dialog in one call. A snapshot
with `{"interactive_only":true}` reduces output to controls with actions.
A fresh screenshot is needed for keyboard and pixel input. One transaction
can include up to 20 actions. Pair mouse down and up in the same batch.

Only one NOCA session controls this desktop at once. A change in window,
focus or screen state may invalidate an observation. Ask the agent to
observe again before retrying any input whose outcome is uncertain.

For a first test, ask the agent to open a page, click a harmless control and
report the visible result. For scheduled work, specify what to do if the site
requests a login or the page changes. Keep Automnia and the Gateway running
when the job is due.

These switches govern OpenClaw's named tools. Full command access and
desktop control can reach other apps, including browsers. Browser profiles
separate site sessions on the same computer. Use separate OS accounts or
machines when jobs require a stronger isolation boundary.

## 5. Plug-ins: install, configure, verify

Open **Plugins** from the left rail. The top search field filters installed
plugins; typing `/clawhub ` followed by a query switches it to ClawHub plugin
search. Plugin rows provide the actual state and actions:

| Control | Meaning |
| --- | --- |
| **Setup** | Opens the secure fields required by the plugin. |
| **Start** / **Stop** | Enables or disables the plugin. |
| **Refresh** | Re-reads plugin/runtime state. |
| **Manage** | Reveals **Update**, **Inspect**, **Restart**, and **Uninstall**. |
| **Inspect** | Confirms whether the live runtime registered the plugin’s surfaces. |

Safe sequence:

1. Search for the capability or plugin name.
2. Read its description, source, required setup, and permissions. For a third
   party ClawHub result, review the publisher, version, changelog, and security
   scan before installation.
3. Click **Install** only after review. Keep **Pin installs** on when you want
   the version held for repeatable behavior.
4. Click **Setup** if the row calls for it. Put keys, OAuth values, or tokens
   only in the password-style secure field—never in Help or a Command Console
   message.
5. Save, wait for any Gateway restart, then use **Refresh** and **Manage >
   Inspect**. `runtime loaded` is the evidence that a plugin is usable now;
   merely appearing in the list is not proof that its live tools are loaded.
6. Test a small, read-only action and watch **Monitor** for runtime/channel
   evidence before enabling automation or outbound work.

An Automnia agent can help with a complicated plugin task. In Command Console,
give it the plugin name and desired outcome, and ask it to diagnose and repair
what it safely can. The user still supplies a missing account, token, or consent
in the appropriate secure flow. Example:

```text
Check the ClawTalk plugin for this agent. If it is missing, disabled, or not
loaded, use safe runtime diagnostics and repair what you can. Do not ask me to
paste secrets here. Tell me only the secure field or account approval that is
still required, then verify the final runtime state.
```

## 6. ClawTalk: phone calls and SMS

ClawTalk is the Automnia phone/SMS integration. It is configured as a plugin,
not as a phone-number field on the Agent Profile.

### Connect ClawTalk in Automnia

1. Get a valid ClawTalk account/API key from the ClawTalk service. Keep it
   private.
2. In Automnia’s left rail, open **Plugins** and search `ClawTalk`.
3. On the ClawTalk row, review **ClawTalk runtime**. Click **Setup** when the
   row says setup is required. If it is not installed yet, use **Install** first.
4. In the setup dialog, paste the key into **API key** and click **Save Setup**.
   The app installs/enables the plugin when required, saves the key securely,
   restarts/checks the Gateway, then verifies the bot and WebSocket connection.
5. When the dialog closes, use **Refresh**. The ClawTalk overview should show
   **Plugin: enabled**, **Runtime: loaded**, **API key: stored**, and no restart
   requirement. Use **Manage > Inspect** if a value remains pending.
6. Select the intended agent in **Agents** and send a small non-outbound
   Command Console request: `Check ClawTalk status for this agent and report
   the configured phone-channel capabilities. Do not contact anyone.`

### Give an agent a phone number

The phone identity belongs to the ClawTalk account/channel configuration, not
to the card’s **Name** or **Agent ID**. Automnia currently does not expose a
separate `phone number` box on an agent card. After the plugin is connected:

1. Select the agent in **Agents** and use the Command Console.
2. Ask the agent to inspect the ClawTalk status and complete available safe
   setup. It can use the ClawTalk runtime tools to check configuration and
   report the exact remaining account/phone requirement.
3. Provide a number only through the trusted ClawTalk account/configuration
   process that the tool identifies; do not paste private phone details into
   Help. The agent needs a valid recipient and an approved message/call task
   before it can contact anyone.
4. First test with a number and message you control. Review the tool result and
   Monitor evidence. Keep approval enabled for customer, sales, or sensitive
   outbound calls and texts.

Use this safe prompt:

```text
Set up and verify the ClawTalk phone channel for this agent. Inspect the
configuration first and repair only what is safe. Do not call or text anyone.
Tell me the exact remaining secure account, number, or authorization step, and
return the diagnostic evidence.
```

## 7. Telegram: bot setup, pairing, and testing

Telegram requires a bot token from Telegram and a configured Telegram channel.
It does not use a normal username/password login in Automnia.

1. In Telegram, open the official **@BotFather**, run `/newbot`, and follow the
   prompts. Save the returned bot token in a secure place. Do not paste it into
   Help or normal chat.
2. In Automnia, open **Plugins** and search `Telegram`. If a Telegram plugin is
   available, install/start it as needed, then choose **Setup** and enter the
   token only in the secure setup field. Save and wait for the Gateway restart
   if requested.
3. Click **Refresh**, then **Manage > Inspect** to verify the runtime. In
   **Monitor**, check the newest channel/lifecycle event rather than assuming
   that a successful save means Telegram is delivering messages.
4. Start with direct-message pairing, the safest default. Message the bot from
   your Telegram account. The OpenClaw pairing code is time-limited; approve it
   through the configured OpenClaw pairing path. If the current app does not
   show a dedicated pairing control, ask a selected agent in Command Console to
   check Telegram pairing status, or use the documented OpenClaw pairing
   command in an advanced local setup.
5. For a group, add the bot, use the numeric Telegram user ID in the sender
   allowlist, and use the negative group chat ID under the group configuration.
   These are different values. Keep `requireMention` on for the first test and
   test with `@your_bot_username ping`.

For a one-owner bot, use an explicit numeric allowlist rather than public
access. Do not choose a public/open policy with powerful agent tools. In
BotFather, review Privacy Mode and group permissions; a bot may need Privacy
Mode disabled or admin status to see every group message. Remove and re-add it
to the group after changing that setting.

## 8. Google Workspace email, Calendar, Drive, Sheets, and Docs with Gog

`gog` is the bundled Google Workspace CLI skill. It can support Gmail,
Calendar, Drive, Contacts, Sheets, and Docs after the **gog** binary and Google
OAuth are configured. It is not Automnia’s account sign-in and it is not the
same thing as Google Vertex model authentication.

### Prepare the agent in Automnia

1. Create or edit a focused agent such as `gmail-ops` using **Recruit** or
   **Agents > card > Edit**.
2. In the editor’s **Skills** tab, search for `gog` and enable it for the agent
   if it is shown as available. Also consider **taskflow-inbox-triage** for a
   durable inbox workflow.
3. In **Policy sandbox**, allow only the workspace/tools the workflow needs.
   Start with read-only email research; do not grant bulk deletion, outbound
   mail, calendar edits, or broad Drive access by default.
4. Select the agent and use Command Console to ask it to check Gog readiness.
   If `gog` is missing, the agent can identify the missing binary or OAuth step;
   it cannot bypass Google consent.

### Configure Gog and Google Cloud OAuth

This is a one-time local/Google Cloud setup. It is intentionally outside a
normal Automnia form because it creates a Google OAuth client and opens Google
consent in a browser.

1. In Google Cloud Console, create or select a project dedicated to this
   personal/workspace automation.
2. In **APIs & Services > Library**, enable only the APIs required for the
   first workflow: Gmail API for email, then Calendar API, Drive API, Google
   Sheets API, Google Docs API, and People API only when needed.
3. In **Google Auth Platform**, configure Branding and Audience. For a personal
   setup, choose the appropriate external audience, add yourself as a test user
   while testing, and publish the OAuth app when Google’s workflow permits it
   so refresh tokens do not expire under a short testing window.
4. In **APIs & Services > Credentials**, choose **Create credentials > OAuth
   client ID > Desktop app**. Download the client JSON to a protected local
   folder. Treat the file as sensitive and never upload it to Help, Agent Files,
   or a project repository.
5. Install the `gog` binary if Automnia/Gog reports it missing. On a supported
   macOS setup the documented route is `brew install openclaw/tap/gogcli`.
6. Either have a trusted Command Console agent walk you through the local setup
   or run the guided command locally:

```bash
gog auth setup you@example.com --gcloud-project YOUR_PROJECT_ID \
  --credentials /protected/path/client_secret.json --login
```

7. Grant only the services needed for the agent:

```bash
gog auth add you@example.com --services gmail,calendar,drive,docs,sheets,contacts
gog auth list --check
```

For email triage, begin with a Gmail read-only scope when supported by the Gog
version, then add write/send privileges only after a successful read-only test.
Gog stores refresh tokens in the operating-system credential store when it is
available; never place those tokens in an agent prompt or repository.

### Safe Gmail agent workflow

1. Ask the agent to list/search a small inbox sample and produce categories,
   summaries, draft responses, and items needing approval.
2. Keep sending, archiving, labeling, deleting, forwarding, and calendar
   creation off until you review the initial report.
3. When ready, give a named approval boundary: “Create drafts only” is safer
   than “handle my email.”
4. For recurring work, use a Mission or a scheduled heartbeat only after the
   direct Command Console workflow produced the correct result and Monitor
   shows clean evidence.

Example:

```text
Use the configured Gog Gmail access to review unread mail from the last seven
days. Group it by urgency, summarize each thread, and prepare reply drafts.
Do not send, archive, label, delete, forward, or create calendar events. Return
the draft text and a short approval checklist.
```

## 9. Google Cloud and always-on agents

Automnia’s hosted-credit relay is operated by Automnia; customers do not need
to deploy it to use hosted credits. Use **Settings > Account** to
check the selected AI service, credit balance, and provider eligibility.

Use a personal Google Cloud project when you need one of these separate goals:

- a Gog OAuth client for Gmail/Calendar/Drive automation;
- Google Vertex AI credentials for an eligible BYOK model route;
- an always-on OpenClaw Gateway on a Compute Engine VM.

For a personal always-on Gateway, the documented architecture is a small
Compute Engine VM with Docker, persistent `~/.openclaw` state, a protected
Gateway token, and SSH port forwarding. Keep the Gateway loopback-only unless
you deliberately configure firewalling, HTTPS, and authentication. Use a
dedicated least-privilege service account for automation; do not give it the
Google Cloud Owner role. This is an advanced deployment: ask an Automnia agent
to plan and verify it, but review the cloud project, billing, IAM, network, and
secrets decisions yourself before authorizing changes.

## 10. YouTube and content operations

Automnia can help with YouTube research and content production through skills
such as **summarize**, **video-frames**, **browser-automation**, **diagram-maker**,
and Google Workspace tools. The useful workflows are different from publishing:

| Goal | Safe initial workflow |
| --- | --- |
| Research a channel/video | Use `summarize` for transcripts/summaries and browser research; ask for links and evidence. |
| Plan a video | Ask an agent for audience angle, hook, outline, title options, description, chapters, and thumbnail brief. |
| Turn a video into assets | Use transcripts, frame extraction, and a content agent to create clips, posts, emails, and a publishing checklist. |
| Upload/publish/manage YouTube Studio | Requires an explicit trusted YouTube/Google workflow, the needed OAuth/API or browser access, and a final operator approval. There is no generic Automnia “publish to YouTube” button. |

Create a content-focused agent, enable only the relevant skills, and start with
research/drafts. Example:

```text
Research this YouTube channel and its last 12 videos. Use public sources only.
Return a table of topic, hook, length, likely audience, and content gap, then
draft three video concepts. Do not log in, upload, publish, comment, or modify
the channel.
```

## 11. Skills and ClawHub

Skills are instruction bundles that tell an agent when and how to use a
capability. Plugins add runtime code/surfaces; skills teach the agent a
workflow. Both may require an installed binary, OAuth, API key, or approval.

The local skill search/install surface is **Agents > card > Edit > Skills**.
For a new community skill:

1. Search by the result you need, not by a vague product name.
2. Inspect publisher, source, version, required binaries, environment variables,
   permissions, changelog, and security scan.
3. Install only a skill you understand and trust, then enable it only for the
   appropriate agent. Do not make every skill global by default.
4. Run a minimal, read-only test from Command Console. Use **Monitor** for
   evidence.
5. Keep the version pinned when repeatability matters. Review updates before
   applying them.

Advanced OpenClaw commands follow the same safety sequence: search, verify,
then install. `openclaw skills install` targets the active agent workspace by
default; `--global` makes the skill available to all local agents. ClawHub
verification exposes a trust envelope/Skill Card and scans, but a passing scan
is not a substitute for reviewing what the skill can access. Never silently
install a community skill on a user’s behalf.

## 12. Troubleshooting guide

| Symptom | First exact place to check |
| --- | --- |
| No model response | **Settings > Account**, then the agent’s **Edit > Model**, then **Monitor**. |
| Plugin saved but does not work | **Plugins > Refresh > Manage > Inspect**, then **Monitor**. |
| Agent cannot see a skill | **Agents > card > Edit > Skills**; check it is enabled and that its binary/auth requirements are actually ready. |
| Telegram does not answer | **Plugins** runtime inspection, then **Monitor** channel activity and the pairing/allowlist state. |
| ClawTalk will not call/text | **Plugins** ClawTalk runtime overview, then a non-outbound Command Console status check. Confirm account, phone channel, recipient, and explicit approval. |
| Google/Gog fails | Check the Gog binary, OAuth client, enabled APIs, granted scopes, selected account, and OS credential store. Do not expose client JSON or tokens. |
| Gateway shows `MIGRATING` | Wait for `Gateway: ON`; do not launch another gateway. |

When the diagnosis is technical, use an agent for the evidence-gathering part:

```text
Diagnose why this agent cannot use [CAPABILITY]. Inspect only safe local
configuration, plugin/skill readiness, and Monitor-equivalent runtime state.
Do not change settings or contact external services. Return the shortest
evidence-backed fix list and identify any secret or approval I must provide.
```
