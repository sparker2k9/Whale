import type { AgentHookSource } from '../../../../shared/agent-hook-listener/transport/agent-hook-relay'

/** Extra form lines precede payload@- and must end with ` ^`. */
export function buildWindowsAgentHookPostCommand(
  source: AgentHookSource | { delayedExpansion: AgentHookSource; stdinFile?: string },
  extraFormLines: readonly string[] = []
): string {
  const delayed = typeof source === 'object'
  const delimiter = delayed ? '!' : '%'
  const sourceName = delayed ? source.delayedExpansion : source
  const stdinPrefix = delayed && source.stdinFile ? `<"${source.stdinFile}" ` : ''
  const env = (name: string): string => `${delimiter}${name}${delimiter}`
  const invoke = (authArg: string): string =>
    [
      `  ${stdinPrefix}"${env('SystemRoot')}\\System32\\curl.exe" -sS -X POST "http://127.0.0.1:${env('WHALE_AGENT_HOOK_PORT')}/hook/${sourceName}" ^`,
      '    --connect-timeout 0.5 --max-time 1.5 ^',
      '    --noproxy "127.0.0.1" ^',
      '    -H "Content-Type: application/x-www-form-urlencoded" ^',
      `    ${authArg} ^`,
      `    --data-urlencode "paneKey=${env('WHALE_PANE_KEY')}" ^`,
      `    --data-urlencode "tabId=${env('WHALE_TAB_ID')}" ^`,
      `    --data-urlencode "launchToken=${env('WHALE_AGENT_LAUNCH_TOKEN')}" ^`,
      `    --data-urlencode "worktreeId=${env('WHALE_WORKTREE_ID')}" ^`,
      `    --data-urlencode "env=${env('WHALE_AGENT_HOOK_ENV')}" ^`,
      `    --data-urlencode "version=${env('WHALE_AGENT_HOOK_VERSION')}" ^`,
      ...extraFormLines.map((line) => `  ${line}`),
      '    --data-urlencode "payload@-" >nul 2>nul'
    ].join('\r\n')
  // Avoid PowerShell startup; qualify curl to prevent repo-local payload interception.
  return [
    'set "WHALE_HOOK_CURL_CFG="',
    `if defined WHALE_AGENT_HOOK_CURL_CONFIG if exist "${env('WHALE_AGENT_HOOK_CURL_CONFIG')}" set "WHALE_HOOK_CURL_CFG=${env('WHALE_AGENT_HOOK_CURL_CONFIG')}"`,
    'if defined WHALE_HOOK_CURL_CFG (',
    invoke(`-K "${env('WHALE_HOOK_CURL_CFG')}"`),
    ') else (',
    invoke(`-H "X-Whale-Agent-Hook-Token: ${env('WHALE_AGENT_HOOK_TOKEN')}"`),
    ')'
  ].join('\r\n')
}

// curl.exe avoids PowerShell startup and code-page corruption of UTF-8 payloads.
export function buildWindowsAgentHookCurlPostCommand(source: AgentHookSource): string {
  const invoke = (authArg: string): string =>
    [
      '  "%SystemRoot%\\System32\\curl.exe" -sS -X POST',
      `"http://127.0.0.1:%WHALE_AGENT_HOOK_PORT%/hook/${source}"`,
      '--connect-timeout 0.5 --max-time 1.5 --noproxy "127.0.0.1"',
      '-H "Content-Type: application/x-www-form-urlencoded"',
      authArg,
      '--data-urlencode "paneKey=%WHALE_PANE_KEY%"',
      '--data-urlencode "tabId=%WHALE_TAB_ID%"',
      '--data-urlencode "launchToken=%WHALE_AGENT_LAUNCH_TOKEN%"',
      '--data-urlencode "worktreeId=%WHALE_WORKTREE_ID%"',
      '--data-urlencode "env=%WHALE_AGENT_HOOK_ENV%"',
      '--data-urlencode "version=%WHALE_AGENT_HOOK_VERSION%"',
      '--data-urlencode "payload@-"',
      '>nul 2>&1'
    ].join(' ')
  return [
    'set "WHALE_HOOK_CURL_CFG="',
    'if defined WHALE_AGENT_HOOK_CURL_CONFIG if exist "%WHALE_AGENT_HOOK_CURL_CONFIG%" set "WHALE_HOOK_CURL_CFG=%WHALE_AGENT_HOOK_CURL_CONFIG%"',
    'if defined WHALE_HOOK_CURL_CFG (',
    invoke('-K "%WHALE_HOOK_CURL_CFG%"'),
    ') else (',
    invoke('-H "X-Whale-Agent-Hook-Token: %WHALE_AGENT_HOOK_TOKEN%"'),
    ')'
  ].join('\r\n')
}
