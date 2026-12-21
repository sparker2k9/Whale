import type { WhaledTerminalCensus } from '../../../shared/remote-runtime/whaled-lifecycle/whaled-terminal-census'
import {
  assessWhaledLiveDaemonCrossing,
  describeDaemonProtocols,
  type WhaledDaemonProtocolFacts
} from '../../managed-server/activation/whaled-daemon-protocol-crossing'
import { daemonRuntimeDirFor } from '../../daemon/endpoint/publication/daemon-runtime-dir'
import { listLiveDaemonGenerations } from '../../daemon/launch/daemon-generation-liveness'
import { collectWhaledTerminalCensus } from '../diagnostics/whaled-terminal-census'
import { getWhaledStopTerminalAdmission } from '../host-lifecycle/managed-stop/whaled-stop-terminal-admission'

/** Refuse an update that would end a terminal: one running in-process, or one whose daemon the candidate cannot attach. */
export async function assertWhaledTerminalRestartSafe(options: {
  targetVersion: string
  candidateDaemonProtocol: WhaledDaemonProtocolFacts | null
  hostDaemonProtocols?: readonly number[] | null
  collectTerminalCensus?: (signal?: AbortSignal) => Promise<WhaledTerminalCensus>
  /** A wedged daemon answers after its own timeout, which is longer than a host stop may take. */
  signal?: AbortSignal
}): Promise<void> {
  const collectCensus =
    options.collectTerminalCensus ?? ((signal) => collectWhaledTerminalCensus(0, signal))
  const census = await untilAborted(() => collectCensus(options.signal), options.signal)
  const inProcess = census.inProcessSessions ?? 0
  if (inProcess > 0) {
    throw new Error(
      `${inProcess} terminal${inProcess === 1 ? ' runs' : 's run'} inside the whaled process ` +
        'itself because its terminal daemon is degraded or not running. Any restart ends ' +
        `${inProcess === 1 ? 'it' : 'them'}. Close ${inProcess === 1 ? 'it' : 'them'}, then update.`
    )
  }
  const noDaemonStarted =
    census.liveSessions === null &&
    census.inProcessSessions === 0 &&
    Array.isArray(options.hostDaemonProtocols) &&
    options.hostDaemonProtocols.length === 0
  if (noDaemonStarted || census.liveSessions === 0) {
    return
  }
  const unverifiable = `Cannot verify whether active terminal sessions would survive updating to ${options.targetVersion}. Retry once the terminal daemon is healthy or after closing active terminals.`
  if (!options.candidateDaemonProtocol) {
    throw new Error(unverifiable)
  }
  const crossing = assessWhaledLiveDaemonCrossing(
    census,
    options.candidateDaemonProtocol,
    options.hostDaemonProtocols ?? undefined
  )
  if (crossing.state === 'strands-live-terminals') {
    throw new Error(
      `Update ${options.targetVersion} cannot attach live terminal daemon (${describeDaemonProtocols(crossing.unattachable)}). Close active terminals and retry.`
    )
  }
  if (crossing.state === 'unverifiable') {
    throw new Error(unverifiable)
  }
}

/** Starts nothing once the host is stopping, and stops waiting when it stops; the wait itself may have no way to be cancelled. */
export async function untilAborted<T>(
  start: () => Promise<T>,
  signal: AbortSignal | undefined
): Promise<T> {
  if (!signal) {
    return start()
  }
  signal.throwIfAborted()
  const aborted = Promise.withResolvers<never>()
  // The loser of the race must not surface as an unhandled rejection.
  aborted.promise.catch(() => {})
  const onAbort = (): void => aborted.reject(signal.reason)
  // Listening before the work starts: the work itself may be what stops the host.
  signal.addEventListener('abort', onAbort, { once: true })
  try {
    const work = start()
    work.catch(() => {})
    return await Promise.race([work, aborted.promise])
  } finally {
    signal.removeEventListener('abort', onAbort)
  }
}

/**
 * An install's last look before it stops the server: closes terminal admission first, waits for
 * spawns admitted earlier, then counts against the daemon generations alive now. Returns the
 * close for the caller to keep until exit; a refusal reopens admission. A host stop ends every
 * wait and starts no further probe.
 */
export async function closeWhaledTerminalAdmissionForRestart(options: {
  targetVersion: string
  candidateDaemonProtocol: WhaledDaemonProtocolFacts | null
  userDataPath: string
  signal?: AbortSignal
  collectTerminalCensus?: () => Promise<WhaledTerminalCensus>
  listDaemonGenerations?: typeof listLiveDaemonGenerations
}): Promise<{ release: () => void }> {
  const { signal } = options
  // Closed before the count: a terminal admitted after it would die with the stop, uncounted.
  const admission = getWhaledStopTerminalAdmission()
  if (!admission) {
    throw new Error('This server is still starting. Try again in a moment.')
  }
  const drained = await admission.closeAndCount({ lease: true, signal }, async () => {
    // Staging's answer is old by now: a daemon generation may have been replaced since.
    const generations = await untilAborted(
      () =>
        (options.listDaemonGenerations ?? listLiveDaemonGenerations)(
          daemonRuntimeDirFor(options.userDataPath),
          signal
        ),
      signal
    )
    if (!generations) {
      throw new Error(
        `Cannot verify whether active terminal sessions would survive updating to ${options.targetVersion}. Retry once the terminal daemon is healthy or after closing active terminals.`
      )
    }
    await assertWhaledTerminalRestartSafe({
      targetVersion: options.targetVersion,
      candidateDaemonProtocol: options.candidateDaemonProtocol,
      hostDaemonProtocols: generations.map((generation) => generation.protocolVersion),
      collectTerminalCensus: options.collectTerminalCensus,
      signal
    })
  })
  if (!drained.settled) {
    throw new Error('A terminal is still starting on this server. Try again in a moment.')
  }
  return { release: drained.release }
}
