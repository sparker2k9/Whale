import {
  WINDOWS_CLAUDE_BACKGROUND_JOB_GUARD,
  buildPosixClaudeBackgroundJobGuardLines
} from '../../agent-hooks/installation/scripts/claude-background-job-guard'
import { buildPosixFormHookPostCommand } from '../../agent-hooks/installation/scripts/hook-post-command'
import {
  WINDOWS_HOOK_ENDPOINT_LOAD_COMMAND,
  WINDOWS_HOOK_STDIN_READER
} from '../../agent-hooks/installation/scripts/hook-stdin-contract'
import {
  CLAUDE_STATUSLINE_MIN_POST_INTERVAL_SECONDS,
  CLAUDE_STATUSLINE_PATHNAME
} from '../../../shared/agent-usage/rate-limits/claude-statusline-rate-limits'
import { wrapWindowsDirectCmdHookCommand } from '../../agent-hooks/installation/commands/windows-direct-cmd-hook-command'
import { getManagedCommand } from './hook-settings'

const STATUSLINE_CLEANUP_LABEL = 'whale_statusline_cleanup'
const STATUSLINE_PROBE_LABEL = 'whale_statusline_probe'

// PowerShell needs a bare safe path; unsafe paths keep runtime HOME to avoid per-tick PowerShell spawns.
export function getManagedStatusLineCommand(scriptPath: string): string {
  return (
    (process.platform === 'win32' ? wrapWindowsDirectCmdHookCommand(scriptPath) : null) ??
    getManagedCommand(scriptPath)
  )
}

// Forward live usage without OAuth polling; emit no stdout to preserve the terminal statusline.
export function getManagedStatusLineScript(target: 'local' | 'posix' = 'local'): string {
  if (target === 'local' && process.platform === 'win32') {
    return [
      '@echo off',
      'setlocal DisableDelayedExpansion',
      WINDOWS_CLAUDE_BACKGROUND_JOB_GUARD,
      // Endpoint refresh never sets the pane key, so this guard can precede stdin capture.
      'if "%WHALE_PANE_KEY%"=="" exit /b 0',
      // UUID suffixes and sanitized legacy delimiters keep filenames safe.
      'set "WHALE_STATUSLINE_PANE_ID=%WHALE_PANE_KEY:~-36%"',
      'set "WHALE_STATUSLINE_PANE_ID=%WHALE_STATUSLINE_PANE_ID::=_%"',
      // Buffer before spawning curl; per-pane names avoid same-second %RANDOM% collisions.
      'set "WHALE_STATUSLINE_PAYLOAD_FILE=%TEMP%\\whale-claude-statusline-%WHALE_STATUSLINE_PANE_ID%.tmp"',
      `${WINDOWS_HOOK_STDIN_READER} >"%WHALE_STATUSLINE_PAYLOAD_FILE%" 2>nul`,
      // Builtin throttling avoids findstr and curl spawns on streaming ticks.
      'set "WHALE_STATUSLINE_STAMP_FILE=%TEMP%\\whale-claude-statusline-last-%WHALE_STATUSLINE_PANE_ID%.tmp"',
      'set "WHALE_STATUSLINE_NOW="',
      'set "WHALE_STATUSLINE_TIME=%TIME: =0%"',
      'for /f "tokens=1-3 delims=:.," %%a in ("%WHALE_STATUSLINE_TIME%") do set /a "WHALE_STATUSLINE_NOW=(1%%a %% 100)*3600+(1%%b %% 100)*60+(1%%c %% 100)" 2>nul',
      'set "WHALE_STATUSLINE_LAST="',
      'set "WHALE_STATUSLINE_ELAPSED="',
      'if exist "%WHALE_STATUSLINE_STAMP_FILE%" set /p WHALE_STATUSLINE_LAST=<"%WHALE_STATUSLINE_STAMP_FILE%"',
      'if defined WHALE_STATUSLINE_LAST for /f "delims=0123456789" %%d in ("%WHALE_STATUSLINE_LAST%") do set "WHALE_STATUSLINE_LAST="',
      'if defined WHALE_STATUSLINE_NOW if defined WHALE_STATUSLINE_LAST set /a "WHALE_STATUSLINE_ELAPSED=WHALE_STATUSLINE_NOW-WHALE_STATUSLINE_LAST" 2>nul',
      `if not defined WHALE_STATUSLINE_ELAPSED goto :${STATUSLINE_PROBE_LABEL}`,
      `if %WHALE_STATUSLINE_ELAPSED% GEQ 0 if %WHALE_STATUSLINE_ELAPSED% LSS ${CLAUDE_STATUSLINE_MIN_POST_INTERVAL_SECONDS} goto :${STATUSLINE_CLEANUP_LABEL}`,
      `:${STATUSLINE_PROBE_LABEL}`,
      // Non-subscriber payloads lack rate_limits; skip their endpoint lookup and curl spawn.
      // Escaped quotes match the JSON key, avoiding false matches in paths.
      '"%SystemRoot%\\System32\\findstr.exe" /c:\\"rate_limits\\" "%WHALE_STATUSLINE_PAYLOAD_FILE%" >nul 2>nul',
      `if errorlevel 1 goto :${STATUSLINE_CLEANUP_LABEL}`,
      // Refresh stale endpoint coordinates after Whale restarts, falling back to PTY env.
      WINDOWS_HOOK_ENDPOINT_LOAD_COMMAND,
      `if "%WHALE_AGENT_HOOK_PORT%"=="" goto :${STATUSLINE_CLEANUP_LABEL}`,
      `if "%WHALE_AGENT_HOOK_TOKEN%"=="" goto :${STATUSLINE_CLEANUP_LABEL}`,
      // Stamp only eligible posts so skipped ticks never postpone the next post.
      'if defined WHALE_STATUSLINE_NOW (>"%WHALE_STATUSLINE_STAMP_FILE%" echo %WHALE_STATUSLINE_NOW%)',
      // An always-defined field posts empty configDir when unset, rather than a literal %VAR%.
      'set "WHALE_STATUSLINE_CONFIG_DIR_FIELD=configDir="',
      'if defined CLAUDE_CONFIG_DIR set "WHALE_STATUSLINE_CONFIG_DIR_FIELD=configDir=%CLAUDE_CONFIG_DIR%"',
      'set "WHALE_HOOK_CURL_CFG="',
      'if defined WHALE_AGENT_HOOK_CURL_CONFIG if exist "%WHALE_AGENT_HOOK_CURL_CONFIG%" set "WHALE_HOOK_CURL_CFG=%WHALE_AGENT_HOOK_CURL_CONFIG%"',
      'if defined WHALE_HOOK_CURL_CFG (',
      [
        '  "%SystemRoot%\\System32\\curl.exe" -sS -X POST',
        `"http://127.0.0.1:%WHALE_AGENT_HOOK_PORT%${CLAUDE_STATUSLINE_PATHNAME}"`,
        '--connect-timeout 0.5 --max-time 1.5 --noproxy "127.0.0.1"',
        '-H "Content-Type: application/x-www-form-urlencoded"',
        '-K "%WHALE_HOOK_CURL_CFG%"',
        '--data-urlencode "paneKey=%WHALE_PANE_KEY%"',
        '--data-urlencode "%WHALE_STATUSLINE_CONFIG_DIR_FIELD%"',
        '--data-urlencode "env=%WHALE_AGENT_HOOK_ENV%"',
        '--data-urlencode "version=%WHALE_AGENT_HOOK_VERSION%"',
        '--data-urlencode "payload@%WHALE_STATUSLINE_PAYLOAD_FILE%"',
        '>nul 2>&1'
      ].join(' '),
      ') else (',
      [
        '  "%SystemRoot%\\System32\\curl.exe" -sS -X POST',
        `"http://127.0.0.1:%WHALE_AGENT_HOOK_PORT%${CLAUDE_STATUSLINE_PATHNAME}"`,
        '--connect-timeout 0.5 --max-time 1.5 --noproxy "127.0.0.1"',
        '-H "Content-Type: application/x-www-form-urlencoded"',
        '-H "X-Whale-Agent-Hook-Token: %WHALE_AGENT_HOOK_TOKEN%"',
        '--data-urlencode "paneKey=%WHALE_PANE_KEY%"',
        '--data-urlencode "%WHALE_STATUSLINE_CONFIG_DIR_FIELD%"',
        '--data-urlencode "env=%WHALE_AGENT_HOOK_ENV%"',
        '--data-urlencode "version=%WHALE_AGENT_HOOK_VERSION%"',
        '--data-urlencode "payload@%WHALE_STATUSLINE_PAYLOAD_FILE%"',
        '>nul 2>&1'
      ].join(' '),
      ')',
      `:${STATUSLINE_CLEANUP_LABEL}`,
      'del "%WHALE_STATUSLINE_PAYLOAD_FILE%" >nul 2>nul',
      'exit /b 0',
      ''
    ].join('\r\n')
  }

  return [
    '#!/bin/sh',
    // Builtin capture avoids per-tick cat spawns.
    'payload=',
    'while IFS= read -r whale_statusline_line || [ -n "$whale_statusline_line" ]; do',
    '  payload="${payload}${whale_statusline_line}\n"',
    'done',
    'payload=${payload%?}',
    'if [ -z "$payload" ]; then',
    '  exit 0',
    'fi',
    ...buildPosixClaudeBackgroundJobGuardLines(),
    // Non-subscriber payloads lack rate_limits; avoid spawning curl for them.
    'case "$payload" in',
    '  *\'"rate_limits"\'*) ;;',
    '  *) exit 0 ;;',
    'esac',
    'if [ -n "$WHALE_AGENT_HOOK_ENDPOINT" ] && [ -r "$WHALE_AGENT_HOOK_ENDPOINT" ]; then',
    '  . "$WHALE_AGENT_HOOK_ENDPOINT" 2>/dev/null || :',
    'fi',
    'if [ -z "$WHALE_AGENT_HOOK_PORT" ] || [ -z "$WHALE_AGENT_HOOK_TOKEN" ] || [ -z "$WHALE_PANE_KEY" ]; then',
    '  exit 0',
    'fi',
    // The stable leaf UUID excludes path-unsafe and overlong tab IDs.
    'whale_statusline_pane_id=${WHALE_PANE_KEY##*:}',
    // Legacy numeric leaf IDs were tab-local; include a safe tab ID to isolate their stamps.
    'case "$whale_statusline_pane_id" in',
    "  ''|*[!0-9]*) ;;",
    '  *)',
    '    whale_statusline_tab_id=${WHALE_PANE_KEY%:*}',
    '    case "$whale_statusline_tab_id" in',
    "      ''|*[!A-Za-z0-9._-]*) ;;",
    '      *) whale_statusline_pane_id="${whale_statusline_tab_id}_${whale_statusline_pane_id}" ;;',
    '    esac',
    '    ;;',
    'esac',
    'whale_statusline_stamp="${TMPDIR:-/tmp}/whale-claude-statusline-last-${whale_statusline_pane_id}"',
    // Use the payload clock to avoid per-tick date spawns; fall back if the schema changes.
    'whale_statusline_now=',
    'case "$payload" in',
    '  *\'"total_duration_ms"\'*)',
    '    whale_statusline_duration=${payload#*\'"total_duration_ms"\'}',
    '    whale_statusline_duration=${whale_statusline_duration#*:}',
    '    whale_statusline_duration=${whale_statusline_duration#"${whale_statusline_duration%%[![:space:]]*}"}',
    '    whale_statusline_duration=${whale_statusline_duration%%[!0-9]*}',
    '    case "$whale_statusline_duration" in',
    '      0|[1-9]|[1-9][0-9]*)',
    '        if [ "${#whale_statusline_duration}" -le 15 ]; then',
    '          whale_statusline_now=$((whale_statusline_duration / 1000))',
    '        fi',
    '        ;;',
    '    esac',
    '    ;;',
    'esac',
    'if [ -z "$whale_statusline_now" ]; then',
    '  whale_statusline_now=$(date +%s 2>/dev/null) || whale_statusline_now=',
    'fi',
    // Canonical decimals avoid fatal dash octal errors (008); malformed stamps must fail open.
    'case "$whale_statusline_now" in 0|[1-9]|[1-9][0-9]*) ;; *) whale_statusline_now= ;; esac',
    'if [ -n "$whale_statusline_now" ] && [ -f "$whale_statusline_stamp" ]; then',
    '  whale_statusline_last=',
    '  IFS= read -r whale_statusline_last <"$whale_statusline_stamp" 2>/dev/null || :',
    '  case "$whale_statusline_last" in 0|[1-9]|[1-9][0-9]*) ;; *) whale_statusline_last= ;; esac',
    '  if [ "${#whale_statusline_last}" -gt 15 ]; then whale_statusline_last=; fi',
    '  if [ -n "$whale_statusline_last" ]; then',
    '    whale_statusline_elapsed=$((whale_statusline_now - whale_statusline_last))',
    `    if [ "$whale_statusline_elapsed" -ge 0 ] && [ "$whale_statusline_elapsed" -lt ${CLAUDE_STATUSLINE_MIN_POST_INTERVAL_SECONDS} ]; then`,
    '      exit 0',
    '    fi',
    '  fi',
    'fi',
    'if [ -n "$whale_statusline_now" ]; then',
    '  printf \'%s\' "$whale_statusline_now" >"$whale_statusline_stamp" 2>/dev/null || :',
    'fi',
    ...buildPosixFormHookPostCommand({
      pathname: CLAUDE_STATUSLINE_PATHNAME,
      dataUrlencodeFields: [
        'paneKey=${WHALE_PANE_KEY}',
        'configDir=${CLAUDE_CONFIG_DIR}',
        'env=${WHALE_AGENT_HOOK_ENV}',
        'version=${WHALE_AGENT_HOOK_VERSION}'
      ],
      suffix: ' >/dev/null 2>&1 || true'
    }),
    'exit 0',
    ''
  ].join('\n')
}
