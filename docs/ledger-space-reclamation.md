# Reclaiming Control Center ledger space

SQLite can retain unused pages after old records are removed. The offline ledger
tool reports those pages and can reclaim them without intentionally deleting
records. It does not run during application or Gateway startup.

Run it with Node.js 24 or later. Replace the path below if the state directory
is configured elsewhere. Previewing is read-only:

```powershell
node scripts/compact-control-center-ledger.cjs "$env:USERPROFILE\.openclaw\control-center-ledger\control-center.sqlite"
```

For compaction, first stop Automnia and all other programs using the ledger and
keep them stopped until the command finishes. Ensure sufficient free disk space
for SQLite's temporary copy, then run:

```powershell
node scripts/compact-control-center-ledger.cjs "$env:USERPROFILE\.openclaw\control-center-ledger\control-center.sqlite" --execute --offline
```

The command refuses an incompatible database and fails on a conflicting SQLite
lock. The lock cannot prove all applications are stopped: a process that starts
later may have its writes blocked until compaction finishes. Preview again to
inspect the remaining free-page count. SQLite may retain some space for live
data, so the final size depends on the contents of the ledger.
