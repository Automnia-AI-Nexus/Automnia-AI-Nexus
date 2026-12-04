# UI and UX refinement progress

This list counts distinct implemented changes, not each individual control touched or a planned library integration. The target is 59. Checks are stated at the level actually exercised; a passing build does not by itself prove a live interaction.

1. **Consistent action glyphs:** Phosphor icons replaced inconsistent close, remove, and search glyphs across shared dialogs, search, chat, recruiting, and the workboard. Verified by the client build and the isolated rendered UI smoke.
2. **Startup diagnosis readability:** increased three small diagnostic labels and improved the explanatory note's contrast. Verified by the typography and contrast contract checks and client build; the conditional diagnosis itself was not rendered in the fixture.
3. **Workboard overview:** a sortable, filterable TanStack Table provides an additional view while retaining task cards. Verified by `tests/workboardOverview.test.ts` and the client build.
4. **Touch task overview:** an optional Vaul drawer presents the workboard overview at narrow widths. Verified in the mobile UI smoke with a fixture task and focus-restoration check. Vaul's source repository states that the project is unmaintained; its use is isolated.
5. **Attachment chooser:** an Uppy dashboard selects files for the existing draft and upload path. Verified in the desktop UI smoke by adding and removing a fixture file; resumable upload was not implemented.
6. **Quick Links placement:** the anchored menu remains inside the viewport near the left edge, opens above low triggers when appropriate, and fits short viewports. Verified by `tests/quickLinksPosition.test.ts` and desktop/mobile UI smoke checks.
7. **Quick Links in full-screen chat:** focus can enter the menu, and Escape closes it without closing the chat, including after the attachment chooser closes. Verified by desktop/mobile UI smoke checks; background inert state is refreshed when the menu opens and closes.
8. **Clear workboard filters:** a visible action restores the full overview without reloading or changing tasks. Verified by the workboard interaction test.
9. **Reset workboard sorting:** a separate action restores the original task order. Verified by the workboard interaction test.
10. **Workboard result count:** a live status shows the matching and total task counts, including an empty search. Verified by the workboard interaction test.
11. **Readable workboard statuses:** internal status values are presented as human-readable labels. Verified by the workboard interaction test.
12. **Discoverable table sorting:** unsorted headings show a sorting cue, and sorted headings expose their direction. Verified by the workboard interaction test and scoped lint.
13. **Keyboard access to the wide table:** the horizontally scrollable overview is a named, focusable region with a visible focus indicator. Verified by the workboard interaction test and mobile UI smoke.
14. **Long workboard values:** long task, owner, and mission values can wrap instead of extending an individual table column indefinitely. Verified by the client build and the mobile smoke's computed-style check; a long-value visual inspection remains outstanding.
15. **Clear Quick Links search:** a labeled clear action restores all links and returns focus to the input. Verified by the desktop and mobile UI smoke.
16. **Quick Links result count:** a live result count provides feedback while filtering. Verified by the desktop and mobile UI smoke.
17. **Quick Links keyboard focus:** the search field and clear action expose visible keyboard-focus outlines. Verified by scoped lint and client build; detailed focus-ring visual inspection remains outstanding.
18. **Dependency graph ordering:** React Flow positions prerequisites before dependent tasks, with separate positions for siblings and cyclic tasks. Verified by `tests/workboardGraphLayout.test.ts` and desktop/mobile rendered checks with a dependency edge; cyclic layout was not rendered in the fixture.
19. **Quick Links search matching:** React Aria's locale-aware filter handles capitalization and accent differences. Verified by desktop/mobile smoke searches using an accented query.
20. **Attachment capacity guidance:** Uppy shows remaining file slots and cross-draft space and applies these limits before files are added to the draft. The desktop UI smoke verifies the remaining-slot display after adding a file; the total-byte limit was build checked but not exercised end-to-end.
21. **Large workboard overview:** TanStack Virtual renders a bounded set of rows when more than 100 tasks match, with a full-list option and scroll reset after filtering or sorting. Verified by `tests/workboardOverview.test.ts` and a 122-task desktop fixture that scrolls, filters, and switches to all rows. The underlying task cards are not virtualized.
22. **Settings category icons:** replaced the 12 category and section-heading glyphs with a consistent Phosphor set. Rendered desktop/mobile checks verify all 12 icons and category selection.
23. **Settings search:** React Aria matching handles case and accents, and clearing the search returns focus to the search field. Desktop/mobile fixture checks exercise an accented search and clearing.
24. **Voice provider descriptions:** the Local and Cloud choices use available width and wrap their descriptions instead of clipping them. Rendered fit checks are included in the Settings fixture.
25. **Chat, monitor, and plugin action assets:** Phosphor icons replace the existing glyphs on 20 controls and states, preserving their actions and accessible labels. The client build and general UI smoke cover the affected surfaces; each conditional icon state was not exercised individually.
26. **Agent Chat file-drop feedback:** the composer highlights its drop target and announces whether files can be added or an upload must finish first. The desktop UI smoke exercises the file drag-enter and drag-leave feedback; it does not upload a file during that check.
27. **Agent Chat composer tools:** Browse, Preview files, and Project use consistent Phosphor icons while retaining their existing labels and actions. Desktop/mobile rendered checks verify the controls fit; the desktop fixture also exercises the file-preview chooser.
28. **Full-screen mobile chat header:** the agent picker and parallel switch have enough space, with the icon actions and Quick Links arranged on a separate row. The mobile rendered check verifies visible controls, a picker at least 150 pixels wide, and no overlap with Quick Links.
29. **Attachment chooser layout:** the Uppy chooser uses a cohesive graphite panel, live selection and capacity summaries, a centered drop area, and visible restriction errors. The desktop fixture checks an oversized-file error and file selection; desktop and mobile fixture screenshots were inspected.
30. **Composer attachment tray:** selected files appear under a count with individual removal and a disabled-while-uploading remove-all action. The desktop fixture verifies individual removal and bulk removal without changing the message draft.
31. **Project folder in full-screen chat:** the project-folder panel participates in the chat's dialog focus layer, receives keyboard focus, and closes with Escape without closing chat; focus returns to its trigger. The isolated desktop/mobile UI smoke reproduced the original failure and verified the repaired interaction.

## Partially implemented, not counted

- Workboard form with React Hook Form: build verified; saving, failure, and concurrent draft editing still need focused interaction checks.
- React Aria dialog close focus indicator: build verified; keyboard modality and nested-dialog focus behavior need focused checks.
- React Spring Quick Links entrance: build verified; reduced-motion behavior needs a focused rendered check.

The larger 20-item library plan and the user's subsequent request for 59 refinements remain open. Do not count a dependency installation, a plan, a duplicate control, or an unverified partial implementation as a completed refinement.
