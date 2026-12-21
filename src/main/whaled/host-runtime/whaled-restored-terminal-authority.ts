import type { WhaleRuntimeService } from '../../runtime/whale-runtime'
import type { WhaledFeatureReadiness } from '../../runtime/rpc/startup/whaled-readiness'
import { placeUnshownLiveTerminalsBestEffort } from '../../runtime/terminal/adoption/unshown-live-terminal-placement'
import type { createWhaledStartupTiming } from '../diagnostics/whaled-startup-timing'

/** Restored orchestration authority, the legacy terminal reconcile and unshown placement, in order. */
export async function restoreWhaledTerminalAuthority(
  runtime: WhaleRuntimeService,
  timed: ReturnType<typeof createWhaledStartupTiming>['time'],
  readiness: WhaledFeatureReadiness
): Promise<void> {
  await timed('orchestration', () => runtime.refreshRestoredOrchestrationAuthority())
  readiness.open('orchestration')
  // Terminal inventory stays on the critical path: no latch, every client needs it at connect.
  await timed('reconcile-terminals', () => runtime.reconcileLegacyWorkerTerminals())
  // Off the critical path: it waits for chat continuations and reports what they left.
  void runtime.reportWorkerStopsAcrossRestartOnce()

  await placeUnshownLiveTerminalsBestEffort(runtime)

  readiness.open('unshownPlacement')
}
