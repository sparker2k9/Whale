/** Capture before Whale inserts its managed-script shell. */
export const HOOK_PARENT_CAPTURE = 'WHALE_HOOK_AGENT_PID="${PPID:-}"; export WHALE_HOOK_AGENT_PID; '

const DARWIN_PS_CAPTURE = [
  '    whale_agent_cmdline=$(exec /bin/ps -p "$whale_agent_pid" -o ppid=,args= 2>/dev/null)',
  '    whale_agent_cmdline=${whale_agent_cmdline#"${whale_agent_cmdline%%[! ]*}"}',
  '    whale_agent_ppid=${whale_agent_cmdline%% *}',
  '    whale_agent_cmdline=${whale_agent_cmdline#* }',
  '    whale_agent_cmdline=${whale_agent_cmdline#"${whale_agent_cmdline%%[! ]*}"}',
  // Match the shell on argv[0] only: an agent's prompt in its args can quote this wrapper.
  '    case "${whale_agent_cmdline%% *}" in sh|*/sh|dash|*/dash|bash|*/bash|zsh|*/zsh)',
  '      case "$whale_agent_cmdline" in *WHALE_HOOK_AGENT_PID=*)',
  '        case "$whale_agent_ppid" in ""|0|1|*[!0-9]*) ;; *) whale_agent_pid=$whale_agent_ppid ;; esac ;; esac ;; esac',
  // Match the host probe's timezone when comparing local-time lstart strings.
  '    whale_agent_start=$(TZ=UTC0 LC_ALL=C exec /bin/ps -p "$whale_agent_pid" -o lstart= 2>/dev/null)',
  '    whale_agent_start=${whale_agent_start#"${whale_agent_start%%[! ]*}"}',
  '    whale_agent_start=${whale_agent_start%"${whale_agent_start##*[! ]}"}',
  '    [ -z "$whale_agent_start" ] || whale_agent_process="{\\"pid\\":$whale_agent_pid,\\"platform\\":\\"darwin\\",\\"startTime\\":\\"$whale_agent_start\\"}"'
]

/** Linux reads /proc; macOS needs ps. With `reuseOnToolEvents`, a tool event (`whale_hook_tool_event`, set by
 *  the hook script) takes the pane's last ps answer for the same PID and launch; every other event asks ps
 *  again (Claude sends SessionStart first and Antigravity sends PreInvocation first), so a reused PID never
 *  inherits an old answer. Needs `buildPosixHookMetadataCacheLines` first. */
export function buildHookProcessCapture(
  options: { reuseOnToolEvents?: boolean; createCacheFile?: boolean } = {}
): string[] {
  const writeGuard = options.createCacheFile
    ? '[ -z "$whale_agent_cache" ] || { [ ! -f "$whale_agent_cache" ] && [ -z "$whale_agent_record" ]; }'
    : '[ ! -f "$whale_agent_cache" ]'
  const darwin = options.reuseOnToolEvents
    ? [
        '    whale_agent_cache= whale_agent_cached= whale_agent_header= whale_agent_key="$whale_agent_pid ${#WHALE_AGENT_LAUNCH_TOKEN}:${WHALE_AGENT_LAUNCH_TOKEN:-}"',
        // The pane's header cache file holds the record as its second line.
        '    if whale_hook_cache_file; then',
        '      whale_agent_cache=$whale_hook_cache_path',
        '      whale_hook_cache_read',
        '      whale_agent_header=$whale_hook_cache_line whale_agent_cached=$whale_hook_cache_agent',
        '    fi',
        `    case "\${whale_hook_tool_event:-}:$whale_agent_cached" in "1:$whale_agent_key {\\"pid\\":$whale_agent_pid,\\"platform\\":\\"darwin\\",\\"startTime\\":\\""?*'"}') whale_agent_process=\${whale_agent_cached#"$whale_agent_key "} ;; esac`,
        '    if [ -z "$whale_agent_process" ]; then',
        ...DARWIN_PS_CAPTURE.map((line) => `  ${line}`),
        // Only the hook's own caller (an unwrapped shell's PID is new on every run), and never over another
        // live agent sharing the pane, which would evict it on every switch.
        '      whale_agent_owner=${whale_agent_cached%% *}',
        '      case "$whale_agent_owner" in ""|*[!0-9]*|"$whale_agent_pid") ;; *) ! kill -0 "$whale_agent_owner" 2>/dev/null || whale_agent_cache= ;; esac',
        // A failed ps empties the record, so a later tool event can't reuse another process's answer.
        '      whale_agent_record=${whale_agent_process:+"$whale_agent_key $whale_agent_process"}',
        `      ${writeGuard} || [ "$whale_agent_pid" != "\${WHALE_HOOK_AGENT_PID:-}" ] || [ "$whale_agent_cached" = "$whale_agent_record" ] || whale_hook_cache_write "$whale_agent_cache" "$whale_agent_header" "$whale_agent_record"`,
        '    fi'
      ]
    : DARWIN_PS_CAPTURE
  return [
    'whale_agent_process= whale_agent_pid="${WHALE_HOOK_AGENT_PID:-}"',
    // Field 2 after the command name is ppid; field 20 is the start time in clock ticks since boot.
    'whale_agent_stat_fields() { whale_agent_ppid=${2-}; whale_agent_start=${20-}; }',
    '[ -z "${WHALE_PANE_KEY:-}" ] || case "$whale_agent_pid" in ""|*[!0-9]*) ;; *)',
    '  if [ -r "/proc/$whale_agent_pid/stat" ]; then',
    '    whale_agent_stat= whale_agent_line= whale_agent_boot= whale_agent_start= whale_agent_ppid= whale_agent_cmdline=',
    // Read to EOF: a command name may contain a newline, and the strip below takes the last ") ".
    '    while IFS= read -r whale_agent_line || [ -n "$whale_agent_line" ]; do whale_agent_stat="$whale_agent_stat$whale_agent_line "; whale_agent_line=; done 2>/dev/null < "/proc/$whale_agent_pid/stat"',
    '    whale_agent_stat_fields ${whale_agent_stat##*) }',
    // agy runs hooks via `sh -c`; a shell that forks for it leaves $PPID on that short-lived wrapper.
    '    case "${whale_agent_stat%%) *}" in *" (sh"|*" (dash"|*" (bash"|*" (zsh")',
    '      while IFS= read -r whale_agent_line || [ -n "$whale_agent_line" ]; do whale_agent_cmdline="$whale_agent_cmdline$whale_agent_line "; whale_agent_line=; done 2>/dev/null < "/proc/$whale_agent_pid/cmdline"',
    '      case "$whale_agent_cmdline" in *WHALE_HOOK_AGENT_PID=*)',
    '        case "$whale_agent_ppid" in ""|0|1|*[!0-9]*) ;; *)',
    '          if [ -r "/proc/$whale_agent_ppid/stat" ]; then',
    '            whale_agent_pid=$whale_agent_ppid whale_agent_stat= whale_agent_line= whale_agent_start=',
    '            while IFS= read -r whale_agent_line || [ -n "$whale_agent_line" ]; do whale_agent_stat="$whale_agent_stat$whale_agent_line "; whale_agent_line=; done 2>/dev/null < "/proc/$whale_agent_pid/stat"',
    '            whale_agent_stat_fields ${whale_agent_stat##*) }',
    '          fi ;; esac ;; esac ;; esac',
    '    IFS= read -r whale_agent_boot 2>/dev/null < /proc/sys/kernel/random/boot_id',
    '    case "$whale_agent_start" in ""|*[!0-9]*) ;; *)',
    '      [ -z "$whale_agent_boot" ] || whale_agent_process="{\\"pid\\":$whale_agent_pid,\\"platform\\":\\"linux\\",\\"startTime\\":\\"$whale_agent_boot:$whale_agent_start\\"}" ;; esac',
    // Bash sets OSTYPE on macOS; other shells still ask uname.
    '  elif case "${OSTYPE-}" in darwin*) ;; *) [ "$(uname -s 2>/dev/null)" = Darwin ] ;; esac; then',
    ...darwin,
    '  fi ;;',
    'esac',
    ...buildHookTmuxPaneCapture()
  ]
}

/** A tmux pane's own server, socket and pane id: a hook from inside tmux names a conversation its
 *  server, not the Whale pane, keeps alive; also a lookup hint for the host's attachment check. */
export function buildHookTmuxPaneCapture(): string[] {
  return [
    'whale_tmux_pane=',
    'case "${TMUX_PANE:-}" in %[0-9]*) [ -z "${TMUX:-}" ] || whale_tmux_pane="$TMUX_PANE ${TMUX%,*,*}" ;; esac',
    '[ "$whale_tmux_pane" != "${WHALE_INHERITED_TMUX:-}" ] || whale_tmux_pane='
  ]
}
