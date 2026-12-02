# Recommended next changes

## Repository scan

- About 4,740 tracked files across the app (`src` 303, `server` 122, `electron` 14), tests (216), scripts (160), infrastructure (90), and docs/vendor (3,348 combined).
- CI already has quality, dependency-audit, server-architecture, and release workflows; unit tests and security/audit scripts are defined in `package.json`.
- GitHub reported 3 open Dependabot vulnerabilities on `main` (2 critical, 1 high) during the recent push.

## Priorities

1. **Resolve the dependency alerts first.** Review each affected package and its dependency path, update to patched compatible versions, regenerate the lockfile, then run the dependency audit and relevant tests. Avoid blanket upgrades without checking compatibility.
2. **Add focused regression coverage for the latest activity UI changes.** Cover streaming/finished states, replayed event IDs, and duration display with absent or malformed timestamps; run the focused test plus typecheck/build.
3. **Keep generated output out of source control.** Review `.gitignore` and CI artifacts for cache/build output so local `dist`, `.cache`, and temporary files do not enter commits unless deliberately needed.
4. **Make security status actionable in CI.** Ensure dependency-audit results identify the package and remediation, and that critical/high production dependency issues fail the gate; retain an explicit, time-bounded exception path when an upgrade is blocked.
5. **Keep user-facing docs aligned with releases.** Update the README's feature/version notes and release validation guidance when behavior changes, and link to the relevant test evidence.

These are recommendations from a file/workflow inventory and the GitHub push notice, not a full code, dependency, or CI audit.
