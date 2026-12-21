import { buildPosixFormHookPostCommand } from '../agent-hooks/installation/scripts/hook-post-command'
import { WHALE_AGENT_HOOKS_DISABLED_ENV } from '../../shared/agent-hook-listener/transport/agent-hook-suppression-env'
import { buildPosixScrubSafeEnvRestoreLines } from '../../shared/agent-hook-listener/transport/agent-hook-scrub-safe-env'
import { buildWindowsAgentHookPostCommand } from '../agent-hooks/installation/commands/windows-agent-hook-post-command'
import {
  WINDOWS_HOOK_ENDPOINT_LOAD_COMMAND,
  buildPosixHookPayloadCapture,
  buildPosixHookSpoolLines,
  buildWindowsHookEnvironmentGuardLines
} from '../agent-hooks/installation/scripts/hook-stdin-contract'

export type CommandCodeManagedScriptTarget = 'local' | 'posix'

export function buildCommandCodeManagedScript(
  target: CommandCodeManagedScriptTarget = 'local'
): string {
  if (target === 'local' && process.platform === 'win32') {
    return [
      '@echo off',
      'setlocal DisableDelayedExpansion',
      `if "%${WHALE_AGENT_HOOKS_DISABLED_ENV}%"=="1" exit /b 0`,
      // The pane may still carry a port and token from before Whale restarted.
      WINDOWS_HOOK_ENDPOINT_LOAD_COMMAND,
      'if "%WHALE_AGENT_HOOK_TOKEN%"=="" if not "%WHALE_AGENT_HOOK_PORT%"=="" call :sourceEndpointByPort',
      ...buildWindowsHookEnvironmentGuardLines(),
      buildWindowsAgentHookPostCommand('command-code'),
      'exit /b 0',
      ':sourceEndpointByPort',
      'if not defined APPDATA exit /b 0',
      // CALL reparses arguments, so pass paths through variables and read the port without a child cmd.
      'set "WHALE_COMMAND_CODE_ENDPOINT_DIR=%APPDATA%\\whale-dev\\agent-hooks"',
      'call :scanEndpointDir',
      // Per-worktree profiles live one level down; FOR /R needs a literal root.
      'if not defined WHALE_AGENT_HOOK_TOKEN if exist "%APPDATA%\\whale-dev-wt" for /d %%D in ("%APPDATA%\\whale-dev-wt\\*") do (',
      '  set "WHALE_COMMAND_CODE_ENDPOINT_DIR=%%~fD\\agent-hooks"',
      '  call :scanEndpointDir',
      ')',
      'set "WHALE_COMMAND_CODE_ENDPOINT_DIR=%APPDATA%\\whale\\agent-hooks"',
      'call :scanEndpointDir',
      'exit /b 0',
      ':scanEndpointDir',
      'if defined WHALE_AGENT_HOOK_TOKEN exit /b 0',
      'if exist "%WHALE_COMMAND_CODE_ENDPOINT_DIR%" for /r "%WHALE_COMMAND_CODE_ENDPOINT_DIR%" %%F in (endpoint.cmd) do if exist "%%~fF" (',
      '  set "WHALE_COMMAND_CODE_ENDPOINT_FILE=%%~fF"',
      // A candidate can be locked or disappear between enumeration and FOR /F.
      '  call :maybeSourceEndpoint 2>nul',
      ')',
      'exit /b 0',
      ':maybeSourceEndpoint',
      'if defined WHALE_AGENT_HOOK_TOKEN exit /b 0',
      'for /f "usebackq tokens=1,* delims==" %%K in ("%WHALE_COMMAND_CODE_ENDPOINT_FILE%") do if "%%K"=="set WHALE_AGENT_HOOK_PORT" if "%%L"=="%WHALE_AGENT_HOOK_PORT%" call "%%WHALE_COMMAND_CODE_ENDPOINT_FILE%%" 2>nul',
      'exit /b 0',
      ''
    ].join('\r\n')
  }

  return [
    '#!/bin/sh',
    // Command Code strips TOKEN-named variables from hook env; pane identity survives.
    ...buildPosixScrubSafeEnvRestoreLines(),
    ...buildPosixHookPayloadCapture(),
    `if [ "\${${WHALE_AGENT_HOOKS_DISABLED_ENV}:-}" = 1 ]; then exit 0; fi`,
    ...buildPosixHookSpoolLines('command-code'),
    '__whale_read_ancestor_var() {',
    '  __whale_name="$1"',
    '  __whale_pid="${PPID:-}"',
    '  while [ -n "$__whale_pid" ] && [ "$__whale_pid" != "0" ] && [ "$__whale_pid" != "1" ]; do',
    '    __whale_env=""',
    '    if [ -r "/proc/$__whale_pid/environ" ]; then',
    '      __whale_env=$(tr "\\000" "\\n" < "/proc/$__whale_pid/environ" 2>/dev/null)',
    '    fi',
    '    if [ -z "$__whale_env" ]; then',
    '      __whale_env=$(ps eww -p "$__whale_pid" -o command= 2>/dev/null | tr " " "\\n")',
    '    fi',
    // A scrubbed hook may recover identity, but must never cross a background launch.
    `    if printf '%s\\n' "$__whale_env" | grep -qx '${WHALE_AGENT_HOOKS_DISABLED_ENV}=1'; then return 1; fi`,
    '    __whale_value=$(printf "%s\\n" "$__whale_env" | sed -n "s/^${__whale_name}=//p" | head -n 1)',
    '    if [ -n "$__whale_value" ]; then',
    '      printf "%s\\n" "$__whale_value"',
    '      return 0',
    '    fi',
    '    __whale_pid=$(ps -o ppid= -p "$__whale_pid" 2>/dev/null | tr -d " ")',
    '  done',
    '  return 1',
    '}',
    '__whale_fill_token_from_ancestor() {',
    '  __whale_value=$(__whale_read_ancestor_var WHALE_AGENT_HOOK_TOKEN) || return 0',
    '  [ -n "$__whale_value" ] && export "WHALE_AGENT_HOOK_TOKEN=$__whale_value"',
    '}',
    '__whale_endpoint_value() {',
    '  __whale_endpoint_name="$1"',
    '  __whale_endpoint_path="$2"',
    '  sed -n "s/^${__whale_endpoint_name}=//p" "$__whale_endpoint_path" 2>/dev/null | head -n 1',
    '}',
    '__whale_fill_from_endpoint_file() {',
    '  __whale_endpoint_path="$1"',
    '  [ -r "$__whale_endpoint_path" ] || return 0',
    '  __whale_endpoint_port=$(__whale_endpoint_value WHALE_AGENT_HOOK_PORT "$__whale_endpoint_path")',
    '  if [ -n "${WHALE_AGENT_HOOK_PORT:-}" ] && [ -n "$__whale_endpoint_port" ] && [ "$__whale_endpoint_port" != "$WHALE_AGENT_HOOK_PORT" ]; then',
    '    if [ "$__whale_endpoint_path" = "${WHALE_AGENT_HOOK_ENDPOINT:-}" ]; then WHALE_AGENT_HOOK_ENDPOINT=; fi',
    '    return 0',
    '  fi',
    '  for __whale_endpoint_name in WHALE_AGENT_HOOK_PORT WHALE_AGENT_HOOK_TOKEN WHALE_AGENT_HOOK_ENV WHALE_AGENT_HOOK_VERSION; do',
    '    eval "__whale_current=\\${$__whale_endpoint_name:-}"',
    '    [ -z "$__whale_current" ] || continue',
    '    __whale_endpoint_value=$(__whale_endpoint_value "$__whale_endpoint_name" "$__whale_endpoint_path")',
    '    [ -n "$__whale_endpoint_value" ] && export "$__whale_endpoint_name=$__whale_endpoint_value"',
    '  done',
    '}',
    'if [ -n "$WHALE_AGENT_HOOK_ENDPOINT" ] && [ -r "$WHALE_AGENT_HOOK_ENDPOINT" ]; then',
    '  __whale_fill_from_endpoint_file "$WHALE_AGENT_HOOK_ENDPOINT"',
    'fi',
    '# Recover stripped token metadata by matching the preserved loopback port.',
    'if [ -z "$WHALE_AGENT_HOOK_TOKEN" ] && [ -n "$WHALE_AGENT_HOOK_PORT" ]; then',
    '  for endpoint in \\',
    '    "$HOME/Library/Application Support/whale-dev/agent-hooks"/*/endpoint.env \\',
    '    "$HOME/Library/Application Support/whale-dev/agent-hooks/endpoint.env" \\',
    '    "${XDG_CONFIG_HOME:-$HOME/.config}/whale-dev/agent-hooks"/*/endpoint.env \\',
    '    "${XDG_CONFIG_HOME:-$HOME/.config}/whale-dev/agent-hooks/endpoint.env" \\',
    '    "$HOME/Library/Application Support/whale-dev-wt"/*/agent-hooks/*/endpoint.env \\',
    '    "${XDG_CONFIG_HOME:-$HOME/.config}/whale-dev-wt"/*/agent-hooks/*/endpoint.env \\',
    '    "$HOME/Library/Application Support/whale/agent-hooks/endpoint.env" \\',
    '    "${XDG_CONFIG_HOME:-$HOME/.config}/whale/agent-hooks/endpoint.env"; do',
    '    [ -r "$endpoint" ] || continue',
    '    endpoint_port=$(sed -n "s/^WHALE_AGENT_HOOK_PORT=//p" "$endpoint" | head -n 1)',
    '    if [ "$endpoint_port" = "$WHALE_AGENT_HOOK_PORT" ]; then',
    '      __whale_fill_from_endpoint_file "$endpoint"',
    '      WHALE_AGENT_HOOK_ENDPOINT="$endpoint"',
    '      break',
    '    fi',
    '  done',
    'fi',
    // Last resort for hosts without an endpoint file: read only the token from the parent TUI.
    'if [ -z "$WHALE_AGENT_HOOK_TOKEN" ] && [ -n "$WHALE_PANE_KEY" ] && [ -n "$WHALE_AGENT_HOOK_PORT" ]; then',
    '  WHALE_AGENT_HOOK_ENDPOINT=',
    '  __whale_fill_token_from_ancestor',
    'fi',
    'if [ -z "$WHALE_AGENT_HOOK_PORT" ] || [ -z "$WHALE_AGENT_HOOK_TOKEN" ] || [ -z "$WHALE_PANE_KEY" ]; then',
    '  spool_hook_event',
    '  exit 0',
    'fi',
    // Bound stalled posts and keep payloads and tokens off curl argv.
    ...buildPosixFormHookPostCommand({
      pathname: '/hook/command-code',
      includeLaunchToken: true,
      dataUrlencodeFields: [
        'paneKey=${WHALE_PANE_KEY}',
        'tabId=${WHALE_TAB_ID}',
        'worktreeId=${WHALE_WORKTREE_ID}',
        'env=${WHALE_AGENT_HOOK_ENV}',
        'version=${WHALE_AGENT_HOOK_VERSION}'
      ],
      suffix: ' >/dev/null 2>&1 || spool_hook_event'
    }),
    'exit 0',
    ''
  ].join('\n')
}
