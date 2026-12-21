import { CLAUDE_PRE_TOOL_USE_DECISION } from '../../agent-hooks/tool-events/agent-tool-plugin-hooks'
import { CLAUDE_PERMISSION_REQUEST_DECISION } from '../../agent-hooks/server/claude-permission-hook-hold'

/** How long the POSIX script's PreToolUse curl waits for Whale's answer. */
export const CLAUDE_PRE_TOOL_USE_ANSWER_WAIT_SECONDS = 8

/**
 * Lets Claude Code's PreToolUse hook print Whale's answer (plugins' `agent.tool.before`), and its
 * PermissionRequest hook print a coordinator's or person's answer, instead of a fixed `{}`. Every
 * other event still prints `{}` before it posts. The answer is printed only when it is a decision
 * for that same event; a timeout, an error or no answer prints `{}`, so Claude asks as usual.
 */
export function buildPosixClaudeDecisionPreludeLines(): string[] {
  return [
    'whale_hook_printed=',
    'whale_hook_answer=',
    'whale_hook_decides=',
    // An early exit (a skip path) still prints the `{}` Claude Code needs.
    'whale_hook_finish() {',
    '  [ -z "$whale_hook_printed" ] || return 0',
    '  if [ -n "$whale_hook_answer" ]; then printf \'%s\\n\' "$whale_hook_answer"; else printf \'{}\\n\'; fi',
    '}',
    'trap whale_hook_finish EXIT'
  ]
}

/** On macOS also sets `whale_hook_tool_event` for the process capture. Every tool payload, PreToolUse and
 *  PermissionRequest included, has the only `"tool_name":` key, so any other event costs one failed search.
 *  Matches bytes: the patterns are ASCII, and UTF-8 matching decodes the whole payload for every pattern. */
export function buildPosixClaudeDecisionModeLines(): string[] {
  return [
    'whale_hook_tool_event= whale_hook_lc=${LC_ALL+1} whale_hook_lc_all=${LC_ALL-}',
    // Only a key is followed by a colon; a quoted value never is. Elsewhere `*` matches at once, so hosts that
    // never reuse the record run main's searches. dash sets no OSTYPE; /proc, which macOS lacks, tells Linux apart.
    `whale_hook_tool_glob='*"tool_name":*' whale_hook_reuses=1; case "\${OSTYPE-}" in darwin*) ;; '') [ ! -r /proc/self/stat ] || whale_hook_tool_glob='*' whale_hook_reuses= ;; *) whale_hook_tool_glob='*' whale_hook_reuses= ;; esac`,
    'LC_ALL=C',
    'case "$payload" in',
    '  $whale_hook_tool_glob) whale_hook_tool_event=$whale_hook_reuses',
    '    case "$payload" in',
    `      *'"hook_event_name":"PreToolUse"'*|*'"hook_event_name": "PreToolUse"'*) whale_hook_decides=${CLAUDE_PRE_TOOL_USE_DECISION}; max_time=${CLAUDE_PRE_TOOL_USE_ANSWER_WAIT_SECONDS} ;;`,
    // Why 126 s: Whale answers within its 122 s hold; the managed entry's 130 s timeout outlasts both.
    // An async entry's output is ignored, so it answers `{}` first like any other event.
    `      *'"hook_event_name":"PermissionRequest"'*|*'"hook_event_name": "PermissionRequest"'*) if [ -n "\${WHALE_HOOK_ASYNC:-}" ]; then printf '{}\\n'; whale_hook_printed=1; else whale_hook_decides=${CLAUDE_PERMISSION_REQUEST_DECISION}; max_time=126; fi ;;`,
    "      *) printf '{}\\n'; whale_hook_printed=1 ;;",
    '    esac ;;',
    "  *) printf '{}\\n'; whale_hook_printed=1 ;;",
    'esac',
    'if [ -n "$whale_hook_lc" ]; then LC_ALL=$whale_hook_lc_all; else unset LC_ALL; fi'
  ]
}

/** Captures the post's reply; a failed curl's partial body is dropped, spooled and answered `{}`. */
export function wrapPosixClaudeDecisionPost(postLines: readonly string[]): string[] {
  return [
    // An event that asked for no decision discards the reply, so it skips the capture subshell.
    'if [ -z "$whale_hook_decides" ]; then',
    ...postLines.map((line, index) =>
      index === postLines.length - 1 ? `${line} >/dev/null 2>&1 || spool_hook_event` : line
    ),
    '  exit 0',
    'fi',
    ...postLines.map((line, index) =>
      index === 0
        ? `whale_hook_reply=$(${line}`
        : index === postLines.length - 1
          ? `${line} 2>/dev/null) || { whale_hook_reply=; spool_hook_event; }`
          : line
    ),
    // Only a decision for the event that asked is printed; anything else stays `{}`.
    'case "$whale_hook_decides:$whale_hook_reply" in',
    `  ${CLAUDE_PRE_TOOL_USE_DECISION}:'{"hookSpecificOutput":{"hookEventName":"PreToolUse"'*'}}') whale_hook_answer=$whale_hook_reply ;;`,
    `  ${CLAUDE_PERMISSION_REQUEST_DECISION}:'{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"'*'}}}') whale_hook_answer=$whale_hook_reply ;;`,
    'esac'
  ]
}
