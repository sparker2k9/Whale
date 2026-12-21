import { ANTIGRAVITY_TUI_CONVERSATION_EVENT } from '../../shared/agent-hook-listener/providers/antigravity/antigravity-event-rules'
import { AGENT_HOOK_METADATA_CACHE_DIR } from '../../shared/agent-hook-listener/transport/agent-hook-spool'
import { WINDOWS_NATIVE_HOOK_EXECUTABLE_NAME } from '../agent-hooks/installation/commands/windows-native-hook-executable'
import { buildPosixFormHookPostCommand } from '../agent-hooks/installation/scripts/hook-post-command'
import { buildHookProcessCapture } from '../agent-hooks/installation/scripts/hook-process-capture'
import {
  buildWindowsHookEnvironmentGuardLines,
  WINDOWS_HOOK_ENDPOINT_LOAD_COMMAND
} from '../agent-hooks/installation/scripts/hook-stdin-contract'

const ANTIGRAVITY_NATIVE_HANDLED_EXIT_CODE = 17

// Report idle TUI conversation switches (/resume, /clear) silently so agy leaves title/statusLine untouched.
export function getAntigravityTuiStateScript(
  target: 'local' | 'posix' = 'local',
  windowsRuntimePath = process.execPath
): string {
  if (target === 'local' && process.platform === 'win32') {
    return [
      '@echo off',
      'setlocal DisableDelayedExpansion',
      'if "%WHALE_PANE_KEY%"=="" exit /b 0',
      `set "WHALE_ANTIGRAVITY_EVENT=${ANTIGRAVITY_TUI_CONVERSATION_EVENT}"`,
      WINDOWS_HOOK_ENDPOINT_LOAD_COMMAND,
      ...buildWindowsHookEnvironmentGuardLines(),
      `if exist "%~dp0${WINDOWS_NATIVE_HOOK_EXECUTABLE_NAME}" (`,
      `  "%~dp0${WINDOWS_NATIVE_HOOK_EXECUTABLE_NAME}" antigravity >nul 2>nul`,
      `  if errorlevel ${ANTIGRAVITY_NATIVE_HANDLED_EXIT_CODE} if not errorlevel ${ANTIGRAVITY_NATIVE_HANDLED_EXIT_CODE + 1} exit /b 0`,
      '  if not errorlevel 0 exit /b 0',
      ')',
      'set "ELECTRON_RUN_AS_NODE=1"',
      'set "BUN_BE_BUN=1"',
      'set "BUN_OPTIONS="',
      `if not defined WHALE_AGENT_HOOK_NODE set "WHALE_AGENT_HOOK_NODE=${windowsRuntimePath.replaceAll('%', '%%')}"`,
      'pushd "%~dp0" >nul 2>nul || exit /b 0',
      '"%WHALE_AGENT_HOOK_NODE%" "%~dp0antigravity-hook-post.cjs" >nul 2>nul',
      'popd >nul 2>nul',
      'exit /b 0',
      ''
    ].join('\r\n')
  }

  return [
    '#!/bin/sh',
    '[ -n "${WHALE_PANE_KEY:-}" ] || exit 0',
    'payload=',
    'while IFS= read -r whale_line || [ -n "$whale_line" ]; do payload="${payload}${whale_line}"; [ "${#payload}" -le 65536 ] || exit 0; done',
    'case "$payload" in *\'"agent_state":"idle"\'*|*\'"agent_state": "idle"\'*) ;; *) exit 0 ;; esac',
    'whale_conv_id=',
    'case "$payload" in *\'"conversation_id":"\'*) whale_conv_id=${payload#*\'"conversation_id":"\'} ; whale_conv_id=${whale_conv_id%%\'"\'*} ;; *\'"conversation_id": "\'*) whale_conv_id=${payload#*\'"conversation_id": "\'} ; whale_conv_id=${whale_conv_id%%\'"\'*} ;; esac',
    'case "$whale_conv_id" in [0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f]-[0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f]-[0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f]-[0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f]-[0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f]) ;; *) exit 0 ;; esac',
    '[ -n "$WHALE_AGENT_HOOK_ENDPOINT" ] && [ -r "$WHALE_AGENT_HOOK_ENDPOINT" ] && . "$WHALE_AGENT_HOOK_ENDPOINT" 2>/dev/null || :',
    '[ -n "$WHALE_AGENT_HOOK_PORT" ] && [ -n "$WHALE_AGENT_HOOK_TOKEN" ] || exit 0',
    'whale_stamp_file=',
    'whale_stamp_val="${WHALE_AGENT_HOOK_PORT}:${WHALE_HOOK_AGENT_PID:-}:${whale_conv_id}"',
    'if [ -r "${WHALE_AGENT_HOOK_ENDPOINT:-}" ]; then',
    '  whale_stamp_id=$WHALE_PANE_KEY',
    '  while :; do case "$whale_stamp_id" in *[/:]*) whale_stamp_id="${whale_stamp_id%%[/:]*}_${whale_stamp_id#*[/:]}" ;; *) break ;; esac; done',
    '  case "$whale_stamp_id" in',
    "    ''|*[!A-Za-z0-9._-]*) ;;",
    '    *)',
    `      whale_stamp_dir="\${WHALE_AGENT_HOOK_ENDPOINT%/*}/${AGENT_HOOK_METADATA_CACHE_DIR}"`,
    '      whale_stamp_file="${whale_stamp_dir}/agy-conv-${whale_stamp_id}"',
    '      whale_stamp_prev=',
    '      [ -r "$whale_stamp_file" ] && IFS= read -r whale_stamp_prev <"$whale_stamp_file" 2>/dev/null || :',
    '      [ "$whale_stamp_prev" = "$whale_stamp_val" ] && exit 0 ;;',
    '  esac',
    'fi',
    ...buildHookProcessCapture(),
    `WHALE_ANTIGRAVITY_EVENT=${ANTIGRAVITY_TUI_CONVERSATION_EVENT}`,
    'payload="{\\"conversation_id\\":\\"${whale_conv_id}\\",\\"agent_state\\":\\"idle\\"}"',
    ...buildPosixFormHookPostCommand({
      pathname: '/hook/antigravity',
      includeLaunchToken: true,
      dataUrlencodeFields: [
        'paneKey=${WHALE_PANE_KEY}',
        'tabId=${WHALE_TAB_ID}',
        'worktreeId=${WHALE_WORKTREE_ID}',
        'env=${WHALE_AGENT_HOOK_ENV}',
        'version=${WHALE_AGENT_HOOK_VERSION}',
        'hook_event_name=${WHALE_ANTIGRAVITY_EVENT}',
        'agentProcess=${whale_agent_process}',
        'tmuxPane=${whale_tmux_pane}'
      ],
      failOnHttpError: true,
      suffix: ' >/dev/null 2>&1'
    }),
    'if [ "$?" -eq 0 ] && [ -n "$whale_stamp_file" ]; then',
    '  [ -d "$whale_stamp_dir" ] || mkdir -m 700 "$whale_stamp_dir" 2>/dev/null || :',
    '  umask 077',
    '  printf \'%s\\n\' "$whale_stamp_val" >"${whale_stamp_file}.$$" 2>/dev/null && mv -f "${whale_stamp_file}.$$" "$whale_stamp_file" 2>/dev/null || rm -f "${whale_stamp_file}.$$" 2>/dev/null',
    'fi',
    'exit 0',
    ''
  ].join('\n')
}
