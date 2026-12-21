import type { WhaledManagedStopRequest } from '../../../../shared/remote-runtime/whaled-lifecycle/whaled-stop-request'
import { persistWhaledDaemonRetirementRecord } from './whaled-completed-stop-receipt'
import type { WhaledDaemonRetirement } from '../../daemon/whaled-daemon-retirement'
import { stopWhaledAutomationScheduler } from '../../host-runtime/whaled-automations'
import { holdWhaledTerminalAdmissionUntilExit } from './whaled-stop-terminal-admission'
import { markHostShuttingDown } from '../../../startup/quit/host-shutdown-state'

// Keep daemon imports lazy so entry loading cannot initialize native code.
async function retireLazily(signal?: AbortSignal): Promise<WhaledDaemonRetirement> {
  const { retireWhaledDaemonIfIdle } = await import('../../daemon/whaled-daemon-retirement')
  return retireWhaledDaemonIfIdle(signal ? { signal } : {})
}

/** Record managed-stop outcomes without vetoing the stop. */
export async function prepareWhaledManagedStop(
  request: WhaledManagedStopRequest,
  retire: (signal?: AbortSignal) => Promise<WhaledDaemonRetirement> = retireLazily,
  stopAutomations: () => void = stopWhaledAutomationScheduler,
  holdTerminalAdmission: () => void = holdWhaledTerminalAdmissionUntilExit,
  signal?: AbortSignal
): Promise<void> {
  // Shutting down from here, before the drain, so nothing gated on it starts during retirement.
  markHostShuttingDown()
  // Fence spawns before potentially slow daemon retirement.
  holdTerminalAdmission()
  // Stop dispatch before census so new runs cannot race shutdown.
  stopAutomations()
  if (!request.retireIdleDaemon || signal?.aborted) {
    return
  }
  const outcome = await retire(signal).catch((error: unknown): WhaledDaemonRetirement => ({
    retirement: 'unverifiable',
    liveSessions: null,
    reason: `Retirement failed: ${error instanceof Error ? error.message : String(error)}`
  }))
  // Late completion after the bounded prepare budget elapsed must not write stale receipts.
  if (signal?.aborted) {
    return
  }
  try {
    persistWhaledDaemonRetirementRecord(request, outcome)
  } catch (error) {
    // Missing retirement records remain unverifiable to the completion reader.
    console.error('[whaled] could not record daemon retirement:', error)
  }
}
