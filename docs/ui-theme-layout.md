# UI theme and layout

The renderer loads `src/automnia-app-theme.css` as an ordered set of style
imports. `src/styles/tokens.css` defines shared control and spacing values;
`src/styles/typography.css` defines the type scale. The numbered theme files
then add component and responsive rules. Later rules, selector specificity and
`!important` can change the final result, so inspect computed styles before
changing a token or adding an override. Agent card appearance also depends on
the selected card theme; avoid replacing its colors with global layout rules.

Electron applies operating-system display scaling and a separate renderer zoom.
New profiles start at 100%; a saved user zoom remains authoritative. Ctrl+0
(Command+0 on macOS) resets renderer zoom, and Ctrl/Command plus or minus
changes it. A smaller zoom should not be required to make the layout fit.

Agent Chat is the startup workspace and remains mounted when navigating, so
switching tabs does not discard an in-progress draft. Its profile strip uses
the actual available width and scrolls horizontally when needed. The separate
registry uses its available grid width to choose its column count. The mission
editor and Workboard use natural document height so their contents can scroll
without competing for a fixed viewport. When checking a change, exercise narrow, short, wide and portrait
windows, resized panes, long text and increased zoom. Verify actual computed
sizes, wrapping, scroll access and controls, including the mission editor and
settings; a screenshot or a stylesheet check alone does not prove that every
screen fits. Run `npm run build:client` and `npm run smoke:ui` for the existing
renderer smoke checks. After building, `node_modules/.bin/electron
scripts/smoke-responsive-grid.cjs` also checks grid reflow at three pane widths.

## Desktop review checklist

- Keep window drag regions on the title bar. Mark controls, inputs and tabs as non-draggable. Test buttons with both a pointer and a keyboard.
- Check **Workspace** with long replies, narrow windows and multiple tabs. Streamed content must stay readable while the user scrolls. A step marked **Attention** should remain legible without relying on color alone.
- In **Agents**, switch between Simple, Detailed and List. Open Mira’s **Live** card and expand **Sharing**. Verify that the idle portrait fits the space above the controls and the live video stays visible after resizing.
- In **Recruit**, compare the default Mira portrait with a manual upload. Restore the default and switch to a different template. A previous image must not carry over unless explicitly chosen.
- Check **Settings → Cursor Agent** in light and dark themes. The pointer uses the app emblem. The popup and preview use the selected agent’s identity.
- Inspect text, focus rings and control backgrounds at increased zoom, with reduced motion and in a narrow desktop window.

[Agent Chat screenshot](assets/readme/automnia-agent-chat.png) · [Live card](assets/academy/mira.png) · [Active assignments](assets/academy/teamwork.png)

## Storefront video

The initial slide in `#team-stories` lives in `sections/an-morning.liquid` under `infra/gcloud/shopify-theme`. The “Meet your new” carousel advances every 4.5 seconds. A circular play button marks the center of Mira’s poster. Visitors can click or tap anywhere on the poster to start the video, then use the native playback and volume controls. The video includes English captions. Playback holds the slide. Pausing or finishing the video lets the carousel continue unless the visitor paused the slideshow or prefers reduced motion.

Test first entry, a direct link, a return visit, manual pause, switching slides, tab visibility, the end of playback and reduced motion. Leaving the slide or hiding the tab should pause the video. Returning should never start it. Keep the other team examples accessible by keyboard and touch.

## Storefront calendar

The [weekend walkthrough](https://automnia.app/#schedule) runs inside the practice calendar in `sections/an-tour.liquid`. It shares the demo cursor and scheduler in `assets/an-desktop.js`. The guide assigns Leo a weekend inbox review at 8 AM in the sample calendar’s New York time zone. All entries stay in memory on the page. The walkthrough never contacts an agent or creates a real job.

Check that **Pause** and **Resume** keep the current step. Click an option or choose **Take over** during typing and confirm that the guide stops without clearing the draft. Verify that weekend entries appear on Saturday and Sunday, edit one, then choose **Replay demo**. The edit should survive replay. With reduced motion enabled, the calendar waits for **Play demo**.
