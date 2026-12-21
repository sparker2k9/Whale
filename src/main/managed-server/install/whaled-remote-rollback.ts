// Rollback restores a pre-activation snapshot: older builds may not understand newer state.
// Stop, rescue, restore, then launch; the rescue and fenced journal allow recovery of interrupted steps.
import { logWhaledActivationOutcome } from '../activation/whaled-activation-outcome-log'
import type { WhaledHostTransport } from './whaled-host-transport'
import type { WhaledActivationRecord } from '../activation/whaled-activation-record'
import type { WhaledTerminalCensus } from '../../../shared/remote-runtime/whaled-lifecycle/whaled-terminal-census'
import type { WhaledActivationVerdict } from '../activation/whaled-activation-gate'
import type { WhaledDaemonProtocolFacts } from '../activation/whaled-daemon-protocol-crossing'
import { readWhaledActivationRecord } from '../activation/whaled-activation-record-store'
import { sameWhaledActivationRecord } from '../activation/whaled-activation-transaction'
import type { RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import {
  resolveWhaledActivationReadinessTimeout,
  withWhaledActivationLock
} from '../activation/whaled-activation-lock'
import { whaledActivationFenceRefusal } from '../activation/whaled-activation-fence-hold'
import { WHALED_STARTUP_READINESS_TIMEOUT_MS } from '../../../shared/remote-runtime/whaled-distribution/whaled-profile-preflight'
import { rollbackWhaledLocked } from '../lifecycle/whaled-rollback-transition'

export type WhaledRollbackOptions = {
  conn: WhaledHostTransport
  host: RemoteHostPlatform
  remoteHome: string
  record: WhaledActivationRecord
  nodePath: string
  userDataDir: string
  bindHost: string
  port: number
  census: WhaledTerminalCensus
  /** Close terminal admission, then recount under the host lock; any failure is unverifiable. */
  recountCensus: (admissionFenceId?: string) => Promise<WhaledTerminalCensus>
  /** Reopen admission if rollback leaves the incumbent serving. */
  releaseIncumbentAdmission: (admissionFenceId?: string) => Promise<void>
  /** Expected hash from the client's copy of the rollback target. */
  targetBuildHash: string
  /** Protocol facts from the same target bytes. */
  targetDaemonProtocol: WhaledDaemonProtocolFacts
  readinessTimeoutMs?: number
  now?: () => Date
  sleep?: (ms: number) => Promise<void>
  signal?: AbortSignal
}

export type WhaledRollbackResult =
  | {
      outcome: 'rolled-back'
      target: string
      discarded: string[]
      verdict: WhaledActivationVerdict
    }
  | { outcome: 'refused'; code: string; reason: string }
  | { outcome: 'failed'; code: string; reason: string }

export async function rollbackWhaled(input: WhaledRollbackOptions): Promise<WhaledRollbackResult> {
  const options = {
    ...input,
    readinessTimeoutMs: resolveWhaledActivationReadinessTimeout(
      input.readinessTimeoutMs,
      WHALED_STARTUP_READINESS_TIMEOUT_MS
    )
  }
  return logWhaledActivationOutcome(
    `rollback to ${options.record.previous ?? 'none'}`,
    () =>
      withWhaledActivationLock(
        options,
        async (lock) => {
          if (
            !sameWhaledActivationRecord(await readWhaledActivationRecord(options), options.record)
          ) {
            return {
              outcome: 'refused',
              code: 'whaled_rollback_record_changed',
              reason:
                'The host activation record changed while this rollback was waiting. Refresh the ' +
                'host state and review the new rollback target before trying again.'
            }
          }
          return rollbackWhaledLocked(options, lock)
        },
        async () => {
          const { code, reason } = await whaledActivationFenceRefusal(options, 'rollback')
          return { outcome: 'refused', code, reason }
        }
      ),
    ['rolled-back']
  )
}
