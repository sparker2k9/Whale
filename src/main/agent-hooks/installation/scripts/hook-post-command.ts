import type { AgentHookSource } from '../../../../shared/agent-hook-listener/transport/agent-hook-relay'
import { WHALE_HOOK_RAW_JSON_TRANSPORT } from '../../../../shared/agent-hook-listener/configuration/agent-hook-types'
import { AGENT_HOOK_METADATA_CACHE_DIR } from '../../../../shared/agent-hook-listener/transport/agent-hook-spool'
import {
  escapeCurlConfigValueLines,
  posixCurlCommand,
  resolveCurlFdLine,
  resolveEndpointCurlConfigLines
} from './posix-hook-curl-config'

export {
  buildPosixFormHookPostCommand,
  posixCurlCommand,
  type PosixFormHookPostOptions
} from './posix-hook-curl-config'

const PACK_HOOK_METADATA = `printf '%s\\037%s\\037%s\\037%s\\037%s\\037%s' "$WHALE_PANE_KEY" "$WHALE_TAB_ID" "$WHALE_AGENT_LAUNCH_TOKEN" "$WHALE_WORKTREE_ID" "$WHALE_AGENT_HOOK_ENV" "$WHALE_AGENT_HOOK_VERSION" | base64 | tr -d '\\n'`

/** Defines the pane's file in the endpoint's metadata cache: `whale_hook_cache_file` names it,
 *  `whale_hook_cache_read` reads its two lines (packed header, agent process) and `whale_hook_cache_write`
 *  replaces it; and `whale_hook_pack_metadata`, which reuses the packed header and sibling `.curl` config
 *  while every input matches. */
export function buildPosixHookMetadataCacheLines(): string[] {
  return [
    'whale_hook_cache_file() {',
    '  whale_hook_cache_path=',
    // A stale variable must not create state for an absent Whale installation.
    '  [ -r "${WHALE_AGENT_HOOK_ENDPOINT:-}" ] || return 1',
    '  whale_hook_cache_id=$WHALE_PANE_KEY',
    // Name it like the spool file, which may sit on a Windows drive under WSL.
    '  while :; do case "$whale_hook_cache_id" in *[/:]*) whale_hook_cache_id="${whale_hook_cache_id%%[/:]*}_${whale_hook_cache_id#*[/:]}" ;; *) break ;; esac; done',
    `  whale_hook_cache_path="\${WHALE_AGENT_HOOK_ENDPOINT%/*}/${AGENT_HOOK_METADATA_CACHE_DIR}/pane-$whale_hook_cache_id"`,
    '}',
    // Older scripts read only the first line, and rewrite the file without the second.
    'whale_hook_cache_read() {',
    '  whale_hook_cache_line= whale_hook_cache_agent=',
    '  [ -r "$whale_hook_cache_path" ] || return 0',
    '  { IFS= read -r whale_hook_cache_line; IFS= read -r whale_hook_cache_agent; } 2>/dev/null < "$whale_hook_cache_path"',
    '}',
    'whale_hook_cache_write() {',
    '  [ -d "${1%/*}" ] || mkdir -m 700 "${1%/*}" 2>/dev/null || return 0',
    '  umask 077',
    // Rename so a concurrent event never reads half a line; a failed write must not leave the old lines.
    // `true`, not `:`: a failed redirect on a special builtin exits a POSIX shell.
    `  printf '%s\\n' "$2" \${3:+"$3"} 2>/dev/null > "$1.$$" && mv -f "$1.$$" "$1" 2>/dev/null || { true 2>/dev/null > "$1"; [ ! -e "$1.$$" ] || rm -f "$1.$$" 2>/dev/null; }`,
    '}',
    'whale_hook_meta_curl_write() {',
    '  [ -d "${1%/*}" ] || mkdir -m 700 "${1%/*}" 2>/dev/null || return 1',
    '  umask 077',
    // Keep packed metadata (which embeds launchToken) in an owner-only curl config off argv.
    `  printf 'header = "X-Whale-Agent-Hook-Meta: %s"\\n' "$2" 2>/dev/null > "$1.curl.$$" && mv -f "$1.curl.$$" "$1.curl" 2>/dev/null || { rm -f "$1.curl" "$1.curl.$$" 2>/dev/null; return 1; }`,
    '}',
    'whale_hook_pack_metadata() {',
    // Length prefixes keep different inputs from forming the same key.
    '  whale_hook_meta_key="${#WHALE_PANE_KEY}:$WHALE_PANE_KEY ${#WHALE_TAB_ID}:$WHALE_TAB_ID ${#WHALE_AGENT_LAUNCH_TOKEN}:$WHALE_AGENT_LAUNCH_TOKEN ${#WHALE_WORKTREE_ID}:$WHALE_WORKTREE_ID ${#WHALE_AGENT_HOOK_ENV}:$WHALE_AGENT_HOOK_ENV ${#WHALE_AGENT_HOOK_VERSION}:$WHALE_AGENT_HOOK_VERSION"',
    '  whale_hook_meta_file= whale_hook_meta_curl= whale_hook_cache_agent=',
    '  if whale_hook_cache_file; then',
    '    whale_hook_meta_file=$whale_hook_cache_path',
    '    whale_hook_cache_read',
    '    whale_hook_metadata=${whale_hook_cache_line%% *}',
    '    if [ -n "$whale_hook_metadata" ] && [ "${whale_hook_cache_line#* }" = "$whale_hook_meta_key" ]; then',
    '      whale_hook_meta_curl_line=',
    '      [ ! -r "$whale_hook_meta_file.curl" ] || { IFS= read -r whale_hook_meta_curl_line; } 2>/dev/null < "$whale_hook_meta_file.curl"',
    '      if [ "$whale_hook_meta_curl_line" = "header = \\"X-Whale-Agent-Hook-Meta: $whale_hook_metadata\\"" ] || whale_hook_meta_curl_write "$whale_hook_meta_file" "$whale_hook_metadata"; then',
    '        whale_hook_meta_curl="$whale_hook_meta_file.curl"',
    '      fi',
    '      return 0',
    '    fi',
    '  fi',
    `  whale_hook_metadata=$(${PACK_HOOK_METADATA}) && [ -n "$whale_hook_metadata" ] || return 1`,
    '  if [ -n "$whale_hook_meta_file" ]; then',
    // Write .curl before the cache key so a concurrent hit on the new key never observes an older .curl.
    '    if whale_hook_meta_curl_write "$whale_hook_meta_file" "$whale_hook_metadata"; then',
    '      whale_hook_meta_curl="$whale_hook_meta_file.curl"',
    '    fi',
    '    whale_hook_cache_write "$whale_hook_meta_file" "$whale_hook_metadata $whale_hook_meta_key" "$whale_hook_cache_agent"',
    '  fi',
    '  return 0',
    '}'
  ]
}

type PosixAgentHookPostOptions = {
  curlCommand?: string
  indent?: string
  decisionHeaderVar?: string
  /** Take the header from `buildPosixHookMetadataCacheLines` instead of packing it every event. */
  cachedMetadata?: boolean
  /** Convert -K config paths via wslpath when curlCommand may resolve to Windows curl.exe under WSL. */
  windowsCurlFallback?: boolean
}

export function buildPosixAgentHookPostCommand(
  source: AgentHookSource,
  options: PosixAgentHookPostOptions = {}
): string[] {
  const rawCurlCommand = options.curlCommand ?? 'curl'
  const curlCommand = posixCurlCommand(rawCurlCommand)
  const indent = options.indent ?? '  '
  // Only Claude's and Codex's scripts capture this; the host checks the attachment before trusting it.
  const tmux = source === 'claude' || source === 'codex'
  // Names the decision format the script prints; absent, Whale never waits on plugins.
  const decisionLine = options.decisionHeaderVar
    ? `-H "X-Whale-Hook-Decision: \${${options.decisionHeaderVar}:-}" \\`
    : null
  const url = `"http://127.0.0.1:\${WHALE_AGENT_HOOK_PORT}/hook/${source}"`
  const packMetadata = options.cachedMetadata
    ? ['  whale_hook_pack_metadata && {']
    : [`  whale_hook_metadata=$(${PACK_HOOK_METADATA}) &&`, '  [ -n "$whale_hook_metadata" ] && {']

  const rawJsonInvoke = (
    cfgFlags: readonly string[],
    lineIndent: string,
    prefix = '',
    suffix = ''
  ): string[] => [
    `${lineIndent}${prefix}printf '%s' "$payload" | ${curlCommand} -sS -X POST ${url} \\`,
    `${lineIndent}${indent}--connect-timeout "\${connect_timeout:-0.5}" --max-time "\${max_time:-1.5}" \\`,
    `${lineIndent}${indent}--noproxy "127.0.0.1" \\`,
    ...cfgFlags.map((flag) => `${lineIndent}${indent}${flag} \\`),
    `${lineIndent}${indent}-H "Content-Type: application/json" \\`,
    `${lineIndent}${indent}-H "X-Whale-Agent-Hook-Meta-Encoding: base64" \\`,
    `${lineIndent}${indent}-H "X-Whale-Agent-Process: \${whale_agent_process:-}" \\`,
    ...(tmux ? [`${lineIndent}${indent}-H "X-Whale-Tmux-Pane: \${whale_tmux_pane:-}" \\`] : []),
    ...(decisionLine ? [`${lineIndent}${indent}${decisionLine}`] : []),
    `${lineIndent}${indent}--data-binary @-${suffix}`
  ]

  const formInvoke = (
    cfgFlags: readonly string[],
    lineIndent: string,
    prefix = '',
    suffix = ''
  ): string[] => [
    `${lineIndent}${prefix}printf '%s' "$payload" | ${curlCommand} -sS -X POST ${url} \\`,
    `${lineIndent}${indent}--connect-timeout "\${connect_timeout:-0.5}" --max-time "\${max_time:-1.5}" \\`,
    `${lineIndent}${indent}--noproxy "127.0.0.1" \\`,
    ...cfgFlags.map((flag) => `${lineIndent}${indent}${flag} \\`),
    `${lineIndent}${indent}-H "Content-Type: application/x-www-form-urlencoded" \\`,
    ...(decisionLine ? [`${lineIndent}${indent}${decisionLine}`] : []),
    `${lineIndent}${indent}--data-urlencode "paneKey=\${WHALE_PANE_KEY}" \\`,
    `${lineIndent}${indent}--data-urlencode "tabId=\${WHALE_TAB_ID}" \\`,
    `${lineIndent}${indent}--data-urlencode "worktreeId=\${WHALE_WORKTREE_ID}" \\`,
    `${lineIndent}${indent}--data-urlencode "env=\${WHALE_AGENT_HOOK_ENV}" \\`,
    `${lineIndent}${indent}--data-urlencode "version=\${WHALE_AGENT_HOOK_VERSION}" \\`,
    `${lineIndent}${indent}--data-urlencode "agentProcess=\${whale_agent_process:-}" \\`,
    ...(tmux ? [`${lineIndent}${indent}--data-urlencode "tmuxPane=\${whale_tmux_pane:-}" \\`] : []),
    `${lineIndent}${indent}--data-urlencode "payload@-"${suffix}`
  ]

  const rawJsonWindowsBranch = options.windowsCurlFallback
    ? [
        `    case ${rawCurlCommand} in`,
        '      (*.exe)',
        '        whale_win_tok_cfg= whale_win_meta_cfg= whale_win_tmp_cfg=',
        '        [ -z "$whale_hook_token_cfg" ] || whale_win_tok_cfg=$(wslpath -w "$whale_hook_token_cfg" 2>/dev/null || true)',
        '        [ -z "${whale_hook_meta_curl:-}" ] || [ ! -r "$whale_hook_meta_curl" ] || whale_win_meta_cfg=$(wslpath -w "$whale_hook_meta_curl" 2>/dev/null || true)',
        '        if [ -n "$whale_win_tok_cfg" ] && [ -n "$whale_win_meta_cfg" ]; then',
        ...rawJsonInvoke(['-K "$whale_win_tok_cfg"', '-K "$whale_win_meta_cfg"'], '          '),
        '        else',
        ...escapeCurlConfigValueLines('whale_curl_tok', '"$WHALE_AGENT_HOOK_TOKEN"', '          '),
        '          umask 077',
        '          whale_win_tmp_cfg=$(mktemp "${TMPDIR:-/tmp}/.whale-hook-curl.XXXXXX" 2>/dev/null) &&',
        `          printf 'header = "X-Whale-Agent-Hook-Token: %s"\\nheader = "X-Whale-Agent-Hook-Meta: %s"\\n' "$whale_curl_tok" "$whale_hook_metadata" > "$whale_win_tmp_cfg" 2>/dev/null &&`,
        '          whale_win_tmp_path=$(wslpath -w "$whale_win_tmp_cfg" 2>/dev/null) &&',
        ...rawJsonInvoke(['-K "$whale_win_tmp_path"'], '          '),
        '          whale_win_rc=$?',
        '          [ -z "$whale_win_tmp_cfg" ] || rm -f "$whale_win_tmp_cfg" 2>/dev/null || :',
        '          (exit "$whale_win_rc")',
        '        fi',
        '        ;;',
        '      (*)'
      ]
    : []

  const rawJsonPosixIndent = options.windowsCurlFallback ? '        ' : '    '
  const rawJsonPosixBody = options.cachedMetadata
    ? [
        `${rawJsonPosixIndent}if [ -n "$whale_hook_token_cfg" ] && [ -n "\${whale_hook_meta_curl:-}" ] && [ -r "$whale_hook_meta_curl" ]; then`,
        ...rawJsonInvoke(
          ['-K "$whale_hook_token_cfg"', '-K "$whale_hook_meta_curl"'],
          `${rawJsonPosixIndent}  `
        ),
        `${rawJsonPosixIndent}else`,
        resolveCurlFdLine(`${rawJsonPosixIndent}  `),
        ...escapeCurlConfigValueLines(
          'whale_curl_tok',
          '"$WHALE_AGENT_HOOK_TOKEN"',
          `${rawJsonPosixIndent}  `
        ),
        ...rawJsonInvoke(
          ['-K "$whale_curl_fd"'],
          `${rawJsonPosixIndent}  `,
          `printf 'header = "X-Whale-Agent-Hook-Token: %s"\\nheader = "X-Whale-Agent-Hook-Meta: %s"\\n' "$whale_curl_tok" "$whale_hook_metadata" | { `,
          '; } 3<&0'
        ),
        `${rawJsonPosixIndent}fi`
      ]
    : [
        resolveCurlFdLine(rawJsonPosixIndent),
        ...escapeCurlConfigValueLines(
          'whale_curl_tok',
          '"$WHALE_AGENT_HOOK_TOKEN"',
          rawJsonPosixIndent
        ),
        ...rawJsonInvoke(
          ['-K "$whale_curl_fd"'],
          rawJsonPosixIndent,
          `printf 'header = "X-Whale-Agent-Hook-Token: %s"\\nheader = "X-Whale-Agent-Hook-Meta: %s"\\n' "$whale_curl_tok" "$whale_hook_metadata" | { `,
          '; } 3<&0'
        )
      ]

  const formWindowsBranch = options.windowsCurlFallback
    ? [
        `  case ${rawCurlCommand} in`,
        '    (*.exe)',
        ...escapeCurlConfigValueLines('whale_curl_tok', '"$WHALE_AGENT_HOOK_TOKEN"', '      '),
        ...escapeCurlConfigValueLines(
          'whale_curl_launch',
          '"${WHALE_AGENT_LAUNCH_TOKEN:-}"',
          '      '
        ),
        '      umask 077',
        '      whale_win_tmp_cfg=$(mktemp "${TMPDIR:-/tmp}/.whale-hook-curl.XXXXXX" 2>/dev/null) &&',
        `      printf 'header = "X-Whale-Agent-Hook-Token: %s"\\ndata-urlencode = "launchToken=%s"\\n' "$whale_curl_tok" "$whale_curl_launch" > "$whale_win_tmp_cfg" 2>/dev/null &&`,
        '      whale_win_tmp_path=$(wslpath -w "$whale_win_tmp_cfg" 2>/dev/null) &&',
        ...formInvoke(['-K "$whale_win_tmp_path"'], '      '),
        '      whale_win_rc=$?',
        '      [ -z "$whale_win_tmp_cfg" ] || rm -f "$whale_win_tmp_cfg" 2>/dev/null || :',
        '      (exit "$whale_win_rc")',
        '      ;;',
        '    (*)'
      ]
    : []

  const formPosixIndent = options.windowsCurlFallback ? '      ' : '  '
  const formPosixBody = [
    resolveCurlFdLine(formPosixIndent),
    ...escapeCurlConfigValueLines('whale_curl_tok', '"$WHALE_AGENT_HOOK_TOKEN"', formPosixIndent),
    ...escapeCurlConfigValueLines(
      'whale_curl_launch',
      '"${WHALE_AGENT_LAUNCH_TOKEN:-}"',
      formPosixIndent
    ),
    ...formInvoke(
      ['-K "$whale_curl_fd"'],
      formPosixIndent,
      `printf 'header = "X-Whale-Agent-Hook-Token: %s"\\ndata-urlencode = "launchToken=%s"\\n' "$whale_curl_tok" "$whale_curl_launch" | { `,
      '; } 3<&0'
    )
  ]

  return [
    `if [ "\${WHALE_AGENT_HOOK_TRANSPORT:-}" = "${WHALE_HOOK_RAW_JSON_TRANSPORT}" ] && command -v base64 >/dev/null 2>&1 && command -v tr >/dev/null 2>&1; then`,
    ...packMetadata,
    ...(options.cachedMetadata || options.windowsCurlFallback
      ? resolveEndpointCurlConfigLines('    ')
      : []),
    ...rawJsonWindowsBranch,
    ...rawJsonPosixBody,
    ...(options.windowsCurlFallback ? ['        ;;', '    esac'] : []),
    '  }',
    'else',
    ...formWindowsBranch,
    ...formPosixBody,
    ...(options.windowsCurlFallback ? ['      ;;', '  esac'] : []),
    'fi'
  ]
}
