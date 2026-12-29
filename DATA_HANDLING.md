# Automnia AI Data Handling Notice

Automnia AI is designed as a local-first desktop operator console. App configuration, agent doctrine, workspaces, ledgers, and runtime state live on the operator machine unless a configured model provider, plugin, channel, or agent tool sends data elsewhere.

## Data locations

- Local app state is stored on the operator machine.
- The desktop app keeps managed runtime state under `~/.automnia-control-center/runtime-state` by default. An independent `~/.openclaw` profile stays separate.
- Agent workspaces use folders selected by the operator.
- Release diagnostics and logs may contain operational metadata and should be reviewed before sharing.

## Local-first model

By default, Automnia AI keeps operator configuration, agent doctrine, runtime ledgers, mission history, plugin configuration, local sessions, and selected workspaces on the operator machine. Automnia AI does not require a cloud telemetry service for local operation.

Local-first does not mean every enabled workflow is offline. External providers, plugins, channels, browser actions, and diagnostics can cross the local boundary when the operator configures them to do so.

## Desktop control

An agent with **Computer use** can interact with signed-in apps. Window titles, accessibility data, screenshots and input may enter the agent's conversation history and go to its selected model provider. Close sensitive windows before granting access. Select **Off** under the agent's **Permissions** to revoke desktop tool access. Host command permissions are separate.

The optional NVIDIA NOCA setup downloads a verified release from GitHub for Windows x64, Linux x64 or ARM64, or Apple Silicon macOS. Automnia runs the chosen controllers locally with a session-specific token and certificate. **Test desktop** checks readiness without requesting a screenshot. Each agent needs its own explicit grant and uses its selected model on the shared desktop.

**NVIDIA Browser** uses a separate headless profile per agent. Site data and downloads can remain under the NOCA profiles directory after uninstall. **NVIDIA Terminal** runs commands with your user permissions and requires unrestricted Gateway execution. Page text, optional screenshots, commands and output may go to the selected model. NVIDIA’s packaged browser and terminal listen on all network interfaces over authenticated HTTPS on ports 8001 and 8002 while running. Automnia connects over loopback and does not open the firewall.

## Live calls and Cursor Agent

Nuance receives the agent name, live instructions, a device identifier, time zone and conversation. Microphone and camera sharing start off. Each requires permission and an in-call action. Enter a Nuance key only in the dedicated field.

In **Agents → Live**, review **Mode**, **Access** and **Sharing**. Sharing can include team activity, reply excerpts and full workspace paths. Use **Chat only** to keep Automnia actions out of a call. An assigned task may continue after you disconnect and uses the worker’s model and permissions.

In **Settings → Cursor Agent**, check **Include current clipboard content**. With this enabled, Automnia checks locally for newly copied images. Review the popup before sending. For live pointer replies, the configured model reads submitted files and text. Nuance can receive reply excerpts, workspace paths and the original paths of submitted files. Close the popup to end the call.

See the [live call guide](docs/nuance-live.md) for examples and sharing controls.

## Voice input

- Voice input defaults to **Local**. The recording is held in memory, transcribed on the operator device, and is not sent to a speech provider. Automnia prepares the compact Whisper model when Local mode becomes available, downloads it from Hugging Face once, and caches it for later offline use.
- Local voice input never falls back to an online provider automatically. If local transcription cannot run, the app reports the failure and leaves the operator in control.
- Choosing **Cloud** under Settings → Voice explicitly sends the recording from the local control plane to the authenticated Automnia Cloud speech endpoint, which forwards it to Google Cloud Speech-to-Text (Chirp 3) using Automnia Cloud's configured Google Cloud project. Usage is billed to that project. Cloud mode requires an active Automnia account and internet access; it does not use a local Google sign-in or OpenAI API key.
- The temporary recording is released after transcription. The resulting text is added to the current draft or sent to the selected agent/party, depending on the voice action, and then follows that workflow's storage and provider behavior.

## Operator controls

Use agent tool and workspace policies to minimize access. Stop Automnia AI before creating a state backup, keep backups protected, and remove local state when retiring a device.

This notice describes the current local-first architecture. It is not a substitute for provider-specific privacy terms or legal advice.
