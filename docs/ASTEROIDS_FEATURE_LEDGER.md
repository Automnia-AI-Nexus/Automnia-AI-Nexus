# ORBITAL Asteroids — feature and collaboration ledger

This ledger records shipped work and an explicit, prioritized backlog. “Shipped” means present in `public/asteroids.html`; it does not imply independent review by other agents. Only Ryan Sands is configured in this Automnia runtime, so no other-agent contributions are claimed.

## Shipped in this pass

1. Screen-shake response on collisions and hull damage.
2. Brief cyan impact flash on damage.
3. Muzzle-flash burst when firing.
4. Score multipliers for consecutive asteroid hits.
5. Combo timeout and reset on damage.
6. Combo label rendered in the playfield.
7. Larger, brighter asteroid destruction bursts.
8. Distinct rose-colored burst for smallest asteroid fragments.
9. Deep-space radial nebula backdrop.
10. Reset new effect/combo counters between runs.

## Existing game features preserved

11. Keyboard flight controls and continuous fire.
12. Touch steering and firing.
13. Asteroids split into smaller fragments.
14. Three hull lives and respawn invulnerability.
15. Hyperspace jump.
16. Successive waves with rising asteroid counts.
17. Persistent local best score.
18. Responsive canvas sizing and device-pixel-ratio handling.
19. Reduced-motion preference support is not yet implemented (backlog).
20. Audio controls are not yet implemented (backlog).

## Remaining prioritized work (not yet implemented)

21. Add optional synthesized sound effects with a mute control.
22. Add an audio-level setting persisted locally.
23. Add power-up drops and balanced spawn odds.
24. Add temporary shield power-up.
25. Add rapid-fire power-up.
26. Add screen-reader announcements for wave and hull changes.
27. Add a pause/resume control and Escape shortcut.
28. Add a mobile on-screen hyperspace button.
29. Add mobile pause and mute controls.
30. Add reduced-motion mode and honor `prefers-reduced-motion`.
31. Add adjustable difficulty modes.
32. Add per-wave survival time.
33. Add accuracy and shot-count stats to the end screen.
34. Add local top-five score table.
35. Add confirmation-free restart keyboard shortcut after game over.
36. Add asteroids with distinct motion patterns.
37. Add rare bonus targets.
38. Add clearly visible cooldown/readiness indicators.
39. Add optional screen shake toggle.
40. Add optional color-blind-friendly palettes.
41. Improve touch control calibration and prevent accidental page gestures.
42. Add unit-testable deterministic game simulation.
43. Add smoke test for served `/asteroids.html` and game controls.
44. Verify keyboard focus, contrast, and touch behavior in a real browser.
45. Add visible link into Automnia navigation (requires a separate, scoped shell-navigation change).

## Shipped in follow-up pass

46. Synthesized optional audio with a visible sound toggle; sound defaults off.
47. Audio cues for firing, asteroid destruction, damage, shield absorption, and pickup collection.
48. Pause/resume button and Escape shortcut.
49. Rare random shield and rapid-fire pickups with timed durations.
50. Shield absorbs one collision and displays a pulsing protective ring.
51. Rapid-fire temporarily increases the fire rate.
52. Pickup lifetime and on-field icon rendering.
53. Short-lived pickup status toast and pickup collection burst.
54. Combo and pickup/effect state reset correctly on a fresh run.

## Verification

JavaScript syntax check (`node --check` on the extracted inline script): passed. `npm run build:client`: passed; Vite emitted `dist/asteroids.html`. Build retains the existing >500 kB chunk advisory. No browser-driven gameplay or accessibility test has been run; treat those as open verification risks.
