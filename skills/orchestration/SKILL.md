---
name: orchestration
description: >-
  Run work in separate Whale worker agents and get their results back. Use when
  the user invokes /orchestration, asks for Whale workers or supervision
  (monitor, task DAGs, ask/reply, decision gates), or asks to split,
  parallelize or fan out code changes across agents, worktrees or branches;
  use Whale workers for those. Also use when the work needs a different agent
  (such as Codex from Claude) or its own Whale workspace: "Have Codex (or
  Claude) review this and report back" means an Whale worker of that agent.
  Also use when you are a dispatched worker (a prompt with Task and Dispatch
  IDs: ask, worker_done). Unless the user asks for Whale workers or a named
  agent, searches, reads and research in your workspace stay with your own
  subagents, even in parallel. Use `whale-cli` to hand work off
  with nothing expected back ("hand off", "handover", "give this to another
  agent", "another worktree"), and for terminal control, shell commands,
  worktree management, and reading or waiting on terminals.
---

# Whale Orchestration

This discovery stub loads the version-matched guide from the Whale executable used for this session.

Never substitute a non-Whale subagent tool when the user asked for Whale orchestration.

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
WHALE skills get orchestration
```

That prints the compact, version-matched guide for the exact binary that will handle your
next commands. It covers the normal local coordinator loop and dispatched-worker
obligations. For a conditional action gate such as remote placement, uncertain release
recovery, or expanded DAG work, load only the reference that gate names with
`WHALE skills get orchestration --reference references/<file>.md`
(`--references` lists the names). If that binary rejects `--reference`, run
`WHALE skills get orchestration --full` and read the named bundled reference before acting.

Use the selected executable's `--help` for commands or flags the guide does not cover. A
`runtime_unavailable` error is usually transient while Whale is busy or restarting: wait a few
seconds and retry the command. Before retrying a command that changes something, check whether
it already took effect, and reuse any request ID the error names. `WHALE open` can bring Whale's
window to the front over the user's work, so never run it to retry a failed command. Run it only
when the user asks, or when Whale is really not running: `WHALE status --json` reports
`result.app.running: false` and no `result.app.restarting`, or every command, `WHALE status` included, still cannot connect
after about 30 seconds of retries. If a command fails with `runtime_access_denied`, your
sandbox blocked the connection: re-run it with escalated permissions, and do not run
`WHALE open` or restart Whale. If `skills get` is unknown,
explain that updating Whale restores the guide; use `--help` for read-only discovery and do not
guess unsupported commands.
