/** Why this desktop's last activation on a host failed, so a fence it left behind can say so instead of only "may still be working". In process only; cleared once an activation or recovery settles. */
import { redactSecretLike } from '../../../shared/crash-reporting/crash-report-redaction'
import { errorMessage } from '../../../shared/errors/error-message'
import { ellipsizeCodeUnits } from '../../../shared/text/surrogate-safe-text-slice'
import type { WhaledRemoteExecTarget } from '../install/whaled-remote-runtime-control'
import { whaledActivationTransactionRoot } from './whaled-activation-transaction'

const MAX_REASON_LENGTH = 240

type NoteTarget = WhaledRemoteExecTarget & { remoteHome: string }

const failures = new Map<string, string>()

/** Null when the host can't name itself; a note must never replace the error it describes. */
function whaledActivationHostKey(options: NoteTarget): string | null {
  try {
    const target = options.conn.getTarget()
    const kind = 'kind' in target ? target.kind : 'ssh'
    return `${kind}:${target.id}\0${whaledActivationTransactionRoot(options.host, options.remoteHome)}`
  } catch {
    return null
  }
}

/** The message's first line, with tokens and keys redacted: never a stack or an environment. */
export function shortWhaledActivationFailureReason(error: unknown): string {
  const firstLine = errorMessage(error).split(/\r?\n/u)[0]?.trim() ?? ''
  return ellipsizeCodeUnits(redactSecretLike(firstLine), MAX_REASON_LENGTH)
}

export function noteWhaledActivationFailure(options: NoteTarget, error: unknown): void {
  const key = whaledActivationHostKey(options)
  const reason = shortWhaledActivationFailureReason(error)
  if (key !== null && reason) {
    failures.set(key, reason)
  }
}

export function clearWhaledActivationFailure(options: NoteTarget): void {
  const key = whaledActivationHostKey(options)
  if (key !== null) {
    failures.delete(key)
  }
}

export function lastWhaledActivationFailure(options: NoteTarget): string | null {
  const key = whaledActivationHostKey(options)
  return key === null ? null : (failures.get(key) ?? null)
}
