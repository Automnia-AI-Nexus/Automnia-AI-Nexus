# Automnia AI Nexus Design Tokens

The interface uses a dark, restrained command-center system. The shared tokens in `src/styles/tokens.css` are the source of truth for baseline color, spacing, typography, focus, density, and motion decisions. Component styles should consume those tokens instead of hard-coding a new visual language.

## Colors

The application uses neutral graphite surfaces, light text, and one muted mint action accent. Green, amber, and red communicate success, attention, and failure. Agent artwork, rarity, provider identity, and data visualizations retain their semantic colors.

`src/styles/tokens.css` owns the palette. The legacy `--dui-*`, `--ink-*`, and `--horizon-*` color names are aliases to those tokens. Theme layers must not redefine the palette on bare `html` or `:root` selectors. Explicit appearance preferences and component state tokens remain scoped to their settings or component.

Use `--surface-0` for the lower canvas, `--surface-1` for workspace surfaces, `--surface-2` for raised sections, and `--surface-overlay` for dialogs and popovers. Fields use `--surface-field`. Borders use the soft, default, and strong border tokens. Avoid introducing nearly identical gray literals.

Use `--text-primary` for critical content, `--text-secondary` for normal support copy, and `--text-muted` or `--text-subtle` only for information that is safely de-emphasized. Status should never be communicated by color alone. Each selected rail destination may use its own restrained identity hue across its icon, surface, border, and a compact right-side dot. The selected rail item never uses a colored left marker or a left-edge chip.

## Spacing

Use the `--space-*` tokens for gaps and padding. Panels should group related controls with a compact inner rhythm, then use a larger section gap before the next decision group. Prefer 8px control rounding and 12px to 16px card rounding; only dialogs and major cards use the largest radius.

## Typography

Geist is the primary interface face and Geist Mono is used for identifiers, runtime output, and diagnostics. The typography scale lives in `src/styles/typography.css`. Body text must remain readable at its declared token size; new production UI must not introduce explicit font sizes below the `--dy-type-micro` 11px floor.

`95-typography-polish.css` is the compatibility layer that raises legacy utility classes into the supported scale. It loads before the final `99-horizon-command-center.css` and `100-operator-experience.css` layers, which must preserve that floor.

## Radii

Use the tokenized control radius for inputs and buttons. Operational cards use a medium radius, and major workspace containers and dialogs use the large radius. Keep related elements aligned to the same radius family so the hierarchy reads as one product rather than a collection of widgets.

## Motion

Use the motion duration tokens rather than bespoke animation timing. Transitions should support orientation, hover, and small state changes; they should not obscure runtime state. `data-dui-motion="reduced"` and the operating-system reduced-motion preference both suppress nonessential movement.

## Accessibility Notes

Every interactive control retains a visible keyboard focus ring. Text and surface token pairs are checked in `smoke-ui-contrast-tokens.ts`, and semantic status labels remain visible beside indicators. High-contrast, reduced-glow, density, and neutral-scrollbar options are controlled through UI settings and must be honored by new component work.

## CSS Ownership

Shared tokens and application-shell behavior belong in the ordered theme cascade. New layout-specific visual work should be component-owned CSS whenever it does not need to affect another feature. `99-horizon-command-center.css` and `100-operator-experience.css` retain layout compatibility. They must not give shared primitives a second control skin.

The Button, IconButton, Field, Panel, and Dialog styles own their shared visual roles. Quiet actions stay transparent, primary actions use mint with dark text, and destructive actions retain red cues. Legacy native-control skins exclude these shared classes while retaining their layout rules. Keep keyboard focus, disabled states, high contrast, and reduced motion intact.

Run `node scripts/check-theme-ownership.mjs`, `npm run smoke:ui-contrast`, and the rendered UI smoke checks when changing shared theme behavior.
