// Decorate logged errors with a bounded redacted host tail, never telemetry; missing host evidence preserves the original failure.
import { redactString } from '../../../shared/observability/redactor'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { WHALED_LOG_FILENAME } from './whaled-remote-host-support'
import { execCommand } from '../../ssh/remote-exec/remote-exec-command'
import {
  isWindowsRemoteHost,
  joinRemotePath,
  type RemoteHostPlatform
} from '../../ssh/remote-host/ssh-remote-platform'
import {
  whaledWindowsSlotOpCommand,
  readWhaledWindowsEncodedAnswer
} from './whaled-remote-windows-node'
import { WHALED_WINDOWS_LOG_TAIL_MARKER } from '../host-state/whaled-windows-host-script'
import type { WhaledRemoteExecTarget } from './whaled-remote-runtime-control'

export const WHALED_LOG_TAIL_LINES = 40
export const WHALED_LOG_TAIL_MAX_BYTES = 8 * 1024
// Error decoration must not add an unbounded delay.
const WHALED_LOG_TAIL_TIMEOUT_MS = 10_000

export function whaledLogTailCommand(host: RemoteHostPlatform, slotDir: string): string {
  const log = joinRemotePath(host, slotDir, WHALED_LOG_FILENAME)
  if (isWindowsRemoteHost(host)) {
    return whaledWindowsSlotOpCommand(host, slotDir, 'log-tail', [
      log,
      String(WHALED_LOG_TAIL_MAX_BYTES)
    ])
  }
  return `tail -c ${WHALED_LOG_TAIL_MAX_BYTES} ${quotePosixShell(log)} 2>/dev/null || true`
}

export function parseWhaledLogTail(host: RemoteHostPlatform, output: string): string | null {
  const raw = isWindowsRemoteHost(host)
    ? (readWhaledWindowsEncodedAnswer(output, WHALED_WINDOWS_LOG_TAIL_MARKER) ?? '')
    : output
  const bounded = Buffer.from(raw, 'utf8').subarray(-WHALED_LOG_TAIL_MAX_BYTES).toString('utf8')
  const lines = bounded.replace(/\s+$/u, '').split(/\r?\n/u).slice(-WHALED_LOG_TAIL_LINES)
  const tail = redactString(lines.join('\n'))
  return tail.trim() ? tail : null
}

async function readWhaledLogTail(
  target: WhaledRemoteExecTarget,
  slotDir: string
): Promise<string | null> {
  try {
    // Observe cancellation failures without reusing the already-aborted request signal.
    const output = await execCommand(target.conn, whaledLogTailCommand(target.host, slotDir), {
      wrapCommand: target.host.commandDialect !== 'powershell',
      timeoutMs: WHALED_LOG_TAIL_TIMEOUT_MS
    })
    return parseWhaledLogTail(target.host, output)
  } catch (error) {
    console.warn('[ssh] Could not read the whaled.log tail:', error)
    return null
  }
}

export async function withWhaledLogTail(
  target: WhaledRemoteExecTarget,
  slotDir: string,
  message: string
): Promise<string> {
  const tail = await readWhaledLogTail(target, slotDir)
  return tail ? `${message}\nLast lines of whaled.log:\n${tail}` : message
}
