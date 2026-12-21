---
name: whale-computer-use
description: >-
  Drives the GUI of a local app window in the background through `whale computer`,
  without bringing it forward or taking the user's keyboard and pointer where the
  platform allows: accessibility tree, clicks, typing, menus, dialogs, and screenshots
  in native apps and external browser windows (Chrome, Edge, Safari) or webviews.
  Prefer a programmatic path (shell, filesystem, git, HTTP, existing CLIs) whenever
  it can complete the task. Use only when an app window needs GUI control those
  cannot reach. Do not use for Whale's embedded browser (`whale-cli`).
---

# Whale Computer Use

This discovery stub loads the version-matched guide from the Whale executable used for this session.

## Resolve the CLI for this session

Choose the executable once and reuse it for every later command:

- If the `WHALE_CLI_COMMAND` environment variable is set, use its value. Whale exports it
  in sessions it starts when it knows their executable, such as WSL terminals and agent
  chats.
- Otherwise, in a dev checkout whose session exposes `WHALE_DEV_REPO_ROOT`, use `whale-dev`.
- Otherwise, on Linux outside an Whale-managed terminal, use `whale-ide`. Never run bare
  `whale` there — outside Whale's terminals it normally resolves to the
  GNOME Whale screen reader (`/usr/bin/whale`) and starts speech on the user's machine.
- Otherwise, use `whale`.

Below, `WHALE` is a placeholder for the executable you resolved. Substitute it before
running anything; do not create a shell variable or run `WHALE` literally. This works the
same way in POSIX shells, PowerShell, and cmd.exe.

If the selected executable cannot run, report its exact error and stop. Do not fall through
to another executable, which could silently target a different Whale build. Exception: on
Windows, when `WHALE_CLI_COMMAND` or `WHALE_TERMINAL_HANDLE` is set (Whale supplied the
executable), a sandboxed shell that reports it as not recognized or access denied before
Whale itself runs cannot read Whale's install. Re-run that command, and later Whale commands,
with escalated permissions before giving up.

## Load the version-matched guide before running Whale commands

```text
WHALE skills get computer-use
```

Run `skills get` as shown, without `--json`: `--json` packs the guide into one escaped line.
If your tool cuts the middle out of the guide, read only the missing line range rather than
loading the whole guide again. Prefer `--json` for other commands. Use the selected
executable's `--help` for commands or flags the guide does not cover. A
`runtime_unavailable` error is usually transient while Whale is busy or restarting: wait a
few seconds and retry the command. Before retrying a command that changes something, check
whether it already took effect, and reuse any request ID the error names. `WHALE open` can
bring Whale's window to the front over the user's work, so never run it to retry a failed
command. Run it only when the user asks, or when Whale is really not running:
`WHALE status --json` reports `result.app.running: false` and no `result.app.restarting`, or every command, `WHALE status`
included, still cannot connect after about 30 seconds of retries. If a command fails with
`runtime_access_denied`, your sandbox blocked the connection: re-run it with escalated
permissions, and do not run `WHALE open` or restart Whale. If `skills get` is unknown, explain
that updating Whale restores the guide; use `--help` for read-only discovery and do not guess
unsupported commands.
