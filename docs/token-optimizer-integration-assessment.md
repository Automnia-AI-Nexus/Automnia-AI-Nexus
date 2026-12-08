# Token optimization integration assessment

This is a planning assessment, not an installed optimizer. It is based on the
OpenClaw plugin in `alexgreensh/token-optimizer` at commit
`21c31fe1535c1283e9ab6cda9aa76bb28afef1c0` and this Automnia checkout.

## License and scope

The upstream project is source-available under PolyForm Noncommercial 1.0.0.
Its separate small-business permission permits qualifying internal use, but
expressly excludes inclusion in products or services provided to others. Confirm
the applicable commercial license before copying or bundling upstream code.
The proposed functionality below is a plan, not a claim of code equivalence.

## Existing Automnia behavior

- The hosted relay already budgets input, output, history, tools, and images in
  `infra/gcloud/service/tokenOptimization.js`. These controls do not necessarily
  apply to every direct-provider or Gateway path.
- `server/services/gateway/compactionPolicy.ts` sets Gateway compaction limits;
  Gateway agent turns also attempt native compaction after a context overflow.
- Plugin installation and inventory already have control-plane services. The
  optimizer's OpenClaw hooks would execute in the Gateway rather than in the
  hosted relay, and need to be tested against the actual bundled runtime.

## Proposed first milestone

As a concrete interpretation of a feature subset, implement and test seven of
the upstream OpenClaw README's sixteen waste-pattern categories (7/16, about
44%). This is a count of selected categories, not 40% of the codebase, token
savings, or overall upstream functionality.

1. Identify idle or empty runs when the source records are sufficient.
2. Identify unusually long session histories and compaction pressure.
3. Flag repeated failed attempts and retry churn.
4. Flag cascades of failed tool calls when tool outcomes are available.
5. Identify abandoned sessions, using explicit and documented criteria.
6. Report oversized tool definitions or excessive tool-loading overhead.
7. Report possible unused skills with an explicit observation period and an
   unknown state where invocation data is missing.

Keep detection advisory first. Require an explicit source and confidence for
each finding, avoid treating missing telemetry as zero usage, and do not change
models, disable tools or skills, or discard conversation content automatically.
Use provider-reported usage when available and label estimates. Expose a
backend service with structured output that a later tab can consume; do not add
the tab in this milestone.

## Compatibility and validation

- Confirm session formats, state roots, and provider usage fields for each
  supported Gateway and hosted path before calculating totals or costs.
- The inspected upstream hook checks for `Read` while Automnia's relay tests
  use `read`. Verify tool names and argument shapes with real Gateway events;
  a successful TypeScript build does not prove the hook runs.
- Check isolation between agents and sessions, redaction, bounded storage,
  missing and corrupt records, and behavior across Gateway restarts.
- Compare reports against known fixture sessions; measure before/after token
  use and task outcomes before enabling any behavior that changes context.
- Keep this separate from the future tab and do not claim measured savings
  until actual provider usage supports them.
