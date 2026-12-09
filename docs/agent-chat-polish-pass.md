# Agent Chat and app refinement pass

Implemented in the Pictures/Automnia checkout. The initial request covered 20 Agent Chat improvements; the follow-up added another 20 across the app. Existing worktree changes were retained.

## Installed UI toolkit

The package manifest contains these 21 UI, interaction, state, and validation dependencies: Base UI; Geist; Geist Mono; Sora; Phosphor Icons; React Aria Focus; React Aria Internationalization; React Spring; TanStack Table; TanStack Virtual; Uppy Core; Uppy Dashboard; Uppy React; XYFlow; Framer Motion; React; React DOM; React Hook Form; Vaul; Zod; Zustand.

This pass uses the existing React Aria focus system, Phosphor icons, shared controls, fonts, palette, and motion tokens. It adds no dependencies.

## First 20: Agent Chat and work history

1. Preserve structured tool inputs and outputs, including scalar `0` and `false` results.
2. Extract commands from structured arguments and recognize `file_path` targets.
3. Distinguish cancelled and skipped tools from completed, active, failed, and unconfirmed work; carry those outcomes into edited-file summaries.
4. Recognize nonzero process exit codes as failures even when the transport calls the event finished.
5. Prevent a late start frame from replacing a terminal tool result with stale output.
6. Capture completion timestamps on result-only frames and recover the earlier start timestamp when events arrive out of order.
7. Fall back to meaningful event narration when progress lines contain only transport setup.
8. Search work history by multiple words across commands, paths, descriptions, inputs, outputs, and commentary.
9. Filter failed steps and clear unmatched filters directly from the empty state.
10. Show completed totals and filtered-result totals without changing the underlying history.
11. Expand or collapse details for all currently visible steps.
12. Retain nested disclosure choices when closing the parent history or changing search filters.
13. Keep the first history expansion lazy and defer search updates to prioritize typing responsiveness.
14. Add group step counts and concurrent active-tool counts.
15. Show localized start timestamps and elapsed tool duration inside details.
16. Use semantic outcome icons, restrained row highlighting, and connected timeline markers.
17. Fix summary-grid placement with explicit columns and adapt to the history container width, including narrow desktop panels.
18. Fix the tool-output Wrap CSS conflict; add line counts and clipboard pending/success/error feedback.
19. Add small disclosure and feedback fades, preserve native keyboard disclosures, and expose clear focus rings on history controls.
20. Suppress history motion for both app and OS preferences, including pseudo-elements, and retain textual outcomes in forced colors.

Also fixed an existing Agent Chat build error: startup filtering compared a notice state against the Gateway lifecycle's `starting` value. It now checks the Gateway state and preserves attention notices.

## Next 20: shared app controls and chat refinements

21. Keep loading-button width stable by overlaying the spinner while retaining the accessible action label; stop the spinner under reduced motion.
22. Suppress activation on shared Buttons marked `aria-disabled` while retaining keyboard focus.
23. Apply the same activation guard and disabled appearance to shared IconButtons.
24. Constrain shared button labels within flex layouts and prevent icon buttons shrinking.
25. Style fields marked `aria-invalid` directly, including controls without the optional invalid class.
26. Give read-only inputs and textareas a distinct, readable surface while retaining text selection.
27. Give placeholders consistent token-based color and opacity.
28. Wrap long form labels while preserving the required marker.
29. Connect field errors through `aria-errormessage` and retain caller-supplied description associations.
30. Fit dialogs within dynamic viewport height and device safe areas; reserve scrollbar space inside the body.
31. Add a restrained dialog entrance with app and OS reduced-motion support.
32. Wrap dialog footer actions on narrow displays and constrain long action labels.
33. Exclude inherited disabled controls and hidden sections from dialog focus traversal.
34. Support vertical tab navigation and skip disabled tabs without taking over the other arrow axis.
35. Let panel headings wrap long words and constrain wrapping header actions.
36. Avoid duplicate status-chip labels and announce live values atomically.
37. Let long status-chip labels and values shrink cleanly, with the full accessible label available as a title.
38. Normalize and deduplicate recent prompts, excluding empty entries and duplicate React keys.
39. Explain empty recent-prompt history and unmatched searches; preserve IME composition while using the search form.
40. Show the queued follow-up character count and keyboard save shortcut beside the editor.

## Verification

- Production frontend build and TypeScript compilation.
- Focused lifecycle, edited-file, diff, shared-control, prompt-history, workspace and queued-editor tests.
- Shared UI primitive, interactive-control, typography, contrast-token and theme-ownership checks.
- `scripts/smoke-agent-chat-polish.mjs`: hidden Electron fixture with desktop and narrow layouts, native disclosure interaction, filtering, search, bulk detail controls, retained expansion, wrapping, copy feedback, terminal outcomes, keyboard traversal, caret positioning, and both reduced-motion preferences.
- `scripts/smoke-ui-render.mjs`: full built-application smoke using an isolated fixture and stubbed backend.

These checks verify source and fixture behavior. They do not establish that an already-open installed renderer has reloaded the new frontend or that a live provider run has exercised every outcome. No Gateway restart is required by these source changes.
