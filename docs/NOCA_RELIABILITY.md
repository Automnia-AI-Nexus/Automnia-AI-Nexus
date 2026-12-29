# Desktop control and live steering

[Setup and controls](AGENT_SETUP_GUIDES.md#desktop-command-bar)

## Design decisions

The [OpenAI Skydive guide](https://help.openai.com/en/articles/20001745-using-skydive-on-mac-and-windows)
describes voice, typing, and in-progress guidance. Automnia sends a completed
utterance through its existing speech settings. It binds each correction to
the response selected when dictation began or the user started typing. A
changed or ambiguous target requires review. Automnia does not dispatch
partial speech. Recording starts on a microphone press.

NVIDIA provides separate [computer](https://github.com/NVIDIA/NOCA/blob/v0.0.2/controllers/docs/computer.md),
[browser](https://github.com/NVIDIA/NOCA/blob/v0.0.2/controllers/docs/browser.md)
and [terminal](https://github.com/NVIDIA/NOCA/blob/v0.0.2/controllers/docs/terminal.md)
services. The optional installer verifies all three binaries. Each service
starts on first use and holds its own exclusive session. Browser actions
return fresh element indices with a single-use state ID. Screenshots are
optional. The terminal checks both success and exit status, bounds output
and closes on uncertain transport errors without replaying the command.

The [packaged listeners](https://github.com/NVIDIA/NOCA/blob/v0.0.2/controllers/docs/configuration.md)
for browser and terminal bind all interfaces on fixed ports 8001 and 8002.
Automnia uses a private certificate and per-launch token, checks for an
occupied port, and does not change the firewall. A browser uses a separately
launched headless Chromium process with a per-agent data directory. The
profile persists across sessions. Only grant this to an agent trusted to
access pages on your network. Use the built-in browser for custom network
policy and interactive sign-in. Desktop automation can still see any
visible application, so keep desktop access off for browser-only agents.

## Controller defects addressed

| Failure | Handling |
| --- | --- |
| State from another session reached native dispatch | Require a retained local observation |
| Expired input state reached native dispatch | Check the advertised expiration before mutation |
| A failed or ambiguous action left its observation reusable | Consume the state before dispatch |
| Accessibility reads could use a screenshot ID | Check the semantic lane before the request |
| Negative capture coordinates reached the native backend | Validate capture points as nonnegative safe integers |
| A screenshot could name both a window and a display | Reject conflicting selectors locally |
| Keyboard actions silently ignored an element reference | Require the focused visual target |
| Chords kept stray spaces and empty components | Normalize the chord and reject incomplete keys |
| An unmatched mouse down or up could leave a batch invalid | Pair button events in the same transaction |
| A null batch silently became a single action | Validate the supplied batch before building any input |
| Stop failed while a call was busy | Abort only the owning session, including startup |
| A rejected shutdown could leave the desktop permanently busy | Clear the owner in a nested finally block |
| Background cleanup failure could leak an unhandled rejection | Handle watchdog and idle timer cleanup failures |
| Installation could follow a symlink at the destination directory | Check the destination before writing controller files |

## Responsiveness and UI fixes

1. A controller reuses a bounded pool of authenticated HTTPS connections and closes them on stop.
2. Short readiness polls reduce startup wait between probes.
3. Keyboard focus is probed earlier with a second check if there is no focused result.
4. Window discovery supports a focused filter and a bounded wait for delayed dialogs.
5. Compact snapshots can return interactive elements only. Full snapshots remain available for text.
6. Partial dispatch reports the requested count and first incomplete action.
7. Warm controller calls avoid adjacent duplicate permission reads. Revocation monitoring and result checks remain in place.
8. A fresh workspace with no grants avoids registering an unused NOCA adapter.
9. A confirmed pre-admission rejection can use the existing bounded request retry path even when the retryable flag is absent.
10. Install avoids a redundant full executable hash and status polls skip hashing during download.
11. Settings fetches the grant list and controller state concurrently and lists the agents preventing uninstall.
12. A failed status refresh exposes Retry instead of trapping Settings in a busy state.
13. Changing the edited agent resets the controller panel. Repeated setup clicks and late initial responses cannot race the current action.
14. The command bar is created on demand. It uses the workspace display work area and follows display changes.
15. The bar suppresses duplicate sends, retains rejected drafts and resets on agent change, logout or renderer loss.

## Verification

Run the unit suite with npm run test:unit and the command bar smoke with
electron scripts/smoke-command-bar.cjs. The latter uses a disposable window
and checks IPC, placement, theme changes, recipient changes and lifecycle.
The opt-in scripts/smoke-noca-desktop.mjs test interacts with a uniquely
titled local fixture. scripts/smoke-noca-agents.mjs exercises tool resolution
on permission-only copies and includes an ungranted control.

Windows qualification included a disposable native field, a Chromium field
with DOM readback, a synthetic microphone with simulated transcription, and a
live Mira readiness and stop request steered during execution. These checks do
not measure a speed multiplier or cover native Linux or macOS input.
