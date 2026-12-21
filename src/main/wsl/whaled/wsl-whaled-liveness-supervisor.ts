/** D2c/C6 classify watch exits against fresh running lists and guest incarnation, publishing through onChange. Boot only for visible demand; background work waits for running evidence. Use monotonic timers and reverify after resume. */
import type { WslWhaledConnection } from './wsl-whaled-connection-types'
import { settleExitedDistroRunning } from './wsl-whaled-liveness-stopping-poll'
import { settleFailedSupervisedConnect } from './wsl-whaled-liveness-connect-failure'
import type {
  WslWhaledConnectIntent,
  WslWhaledConnectionStatus
} from './wsl-whaled-connection-status'
import { wslDistroHolderKey } from '../discovery/wsl-distro-holder-record'
import { recoverWslWhaled, type WslWhaledRecoveryReason } from './wsl-whaled-liveness-recovery'
import { supervisedRecoveryContext } from './wsl-whaled-liveness-recovery-context'
import { confirmsRunning, gatherWslLivenessEvidence } from './wsl-whaled-liveness-evidence'
import { settleSupervisedExit } from './wsl-whaled-liveness-exit'
import {
  attachSupervisedWatch,
  defaultSchedule,
  ensureHolderQuietly,
  livenessRunningTarget,
  probeWhaledPort,
  recheckSupervisedArm,
  scheduleSupervisedHeartbeat,
  scheduleSupervisedVerify,
  subscribeWake
} from './wsl-whaled-liveness-monitor'
import {
  admitSupervisedConnect,
  forgetRefusalOnceWhaledProven,
  disarmSupervised,
  isSupervisedSettling,
  isWatchOrHolderExit,
  noteSupervisedExit,
  supervisedEntryFor,
  noteSupervisedLaunchRefusal,
  retireStoppedSupervised,
  WSL_WHALED_HEARTBEAT_MS,
  type Supervised,
  type Trigger,
  type WslWhaledLivenessDependencies,
  type WslWhaledTimer
} from './wsl-whaled-liveness-state'
import {
  classifyWslWhaledLiveness,
  type WslLivenessEvidence,
  type WslLivenessVerdict
} from './wsl-whaled-liveness-verdict'

export class WslWhaledLivenessSupervisor {
  private readonly supervised = new Map<string, Supervised>()
  private readonly now: () => number
  private readonly schedule: (delayMs: number, task: () => void) => WslWhaledTimer
  private readonly heartbeatMs: number
  private readonly unsubscribePower: () => void
  private suspended = false

  constructor(private readonly deps: WslWhaledLivenessDependencies) {
    this.now = deps.monotonicNow ?? (() => performance.now())
    this.schedule = deps.schedule ?? defaultSchedule
    this.heartbeatMs = deps.heartbeatMs ?? WSL_WHALED_HEARTBEAT_MS
    this.unsubscribePower = subscribeWake(deps.subscribePower, (suspended) => {
      this.suspended = suspended
      if (!suspended) {
        for (const entry of this.supervised.values()) {
          this.trigger(entry, { source: 'verify' })
        }
      }
    })
  }

  /** User-initiated (unless `requireRunning`), so it may boot the distro. Resolves once armed. */
  async connect(
    distro: string,
    options: WslWhaledConnectIntent = {}
  ): Promise<WslWhaledConnection> {
    const entry = this.entryFor(distro)
    admitSupervisedConnect(entry, Boolean(options.background))
    // Clear prior failures even if the bridge offer is unchanged.
    const reportReady = entry.busy || (entry.state !== null && entry.state !== 'ready')
    // Explicit connect supersedes pending recovery/rechecks and owns rearming.
    const generation = (entry.generation += 1)
    disarmSupervised(entry)
    // A no-boot connect is background work: its arm re-proves the distro runs, as recovery's does.
    const recheck = options.requireRunning ? this.deps.assertStillRunning : undefined
    let connection: WslWhaledConnection
    let deployed = false
    try {
      connection = await this.deps.manager.ensure(entry.distro, options)
      deployed = true
      if (entry.generation === generation) {
        entry.backoff.reset()
        await this.arm(entry, connection, recheck)
      }
    } catch (error) {
      noteSupervisedLaunchRefusal(entry, error, generation)
      await settleFailedSupervisedConnect(error, {
        current: () => entry.generation === generation,
        deployed,
        incumbent: this.deps.manager.get(entry.distro),
        armIncumbent: (incumbent) => this.arm(entry, incumbent, recheck),
        onStopped: () => this.onDistroStopped(entry),
        verify: () => this.trigger(entry, { source: 'verify' })
      })
      throw error
    }
    if (reportReady && entry.generation === generation) {
      this.publish(entry, { state: 'ready', census: null })
    }
    return connection
  }

  noteHolderExit(distro: string, exit: { code: number | null }): void {
    const entry = this.supervised.get(wslDistroHolderKey(distro))
    if (entry) {
      this.trigger(entry, { source: 'holder', code: exit.code })
    }
  }

  /** The refusal background work may not launch past (see admitSupervisedConnect). */
  heldLaunchRefusal(distro: string): Error | null {
    return this.supervised.get(wslDistroHolderKey(distro))?.launchRefusal ?? null
  }

  /** The user opened work on the host, or its distro stopped: the next relaunch may try again. */
  forgetLaunchRefusal(distro: string): void {
    const entry = this.supervised.get(wslDistroHolderKey(distro))
    if (entry) {
      entry.launchRefusal = null
    }
  }

  async stop(distro: string): Promise<void> {
    const key = wslDistroHolderKey(distro)
    const entry = this.supervised.get(key)
    if (entry) {
      entry.generation += 1
      disarmSupervised(entry)
      this.supervised.delete(key)
    }
    await this.deps.manager.close(distro)
  }

  async dispose(): Promise<void> {
    this.unsubscribePower()
    await Promise.all([...this.supervised.values()].map((entry) => this.stop(entry.distro)))
  }

  /** E9: a poll must wait for this distro's verdict rather than reconnect (see the helper). */
  isSettling(distro: string): boolean {
    return isSupervisedSettling(this.supervised.get(wslDistroHolderKey(distro)), this.now())
  }

  private entryFor(distro: string): Supervised {
    return supervisedEntryFor(this.supervised, distro, this.now(), this.deps.random)
  }

  private publish(entry: Supervised, status: WslWhaledConnectionStatus): void {
    entry.state = status.state
    this.deps.manager.publish(entry.distro, status)
  }

  /**
   * Records who this whaled is and holds the watch; that identity anchors every later verdict.
   * `recheck` (recovery's arm) runs before the watch, the holder and the backoff reset.
   */
  private async arm(
    entry: Supervised,
    connection: WslWhaledConnection,
    recheck?: (distro: string) => Promise<void>
  ): Promise<void> {
    const generation = entry.generation
    const identity = await this.deps.readIdentity(entry.distro, connection.pid)
    // A newer connect owns the entry's identity and watch once it started.
    if (!(await recheckSupervisedArm(entry, recheck, generation))) {
      return
    }
    entry.expected = {
      distroInstance: identity?.distroInstance ?? null,
      whaled: identity?.whaled ?? null
    }
    const watched = Boolean(entry.watch) || (await this.attachWatch(entry, connection)) === 'ready'
    // The watch's probe may be what the terminate killed: then no watch, ready state, holder or
    // backoff reset.
    if (!(await recheckSupervisedArm(entry, recheck, generation))) {
      return
    }
    entry.state = 'ready'
    entry.verifyStreak = 0
    entry.backoff.noteReady(this.now())
    if (!watched) {
      return entry.generation === generation ? this.scheduleVerify(entry) : undefined
    }
    forgetRefusalOnceWhaledProven(entry)
    // A holder that took the previous whaled's idle release just before this launch is gone now.
    await ensureHolderQuietly(this.deps.ensureHolder, entry.distro)
    // Do not overwrite the timer owned by a superseding connect.
    if (entry.generation === generation) {
      this.scheduleHeartbeat(entry)
    }
  }

  private attachWatch(entry: Supervised, connection: WslWhaledConnection) {
    return attachSupervisedWatch(
      entry,
      () => this.deps.openWatch(connection),
      (code) => this.trigger(entry, { source: 'bridge', code }),
      // Nothing proves whaled now: bring the next full check forward to the idle period.
      () => this.scheduleHeartbeat(entry)
    )
  }

  private scheduleHeartbeat(entry: Supervised): void {
    scheduleSupervisedHeartbeat(
      entry,
      this.schedule,
      this.now,
      this.heartbeatMs,
      this.trigger.bind(this, entry)
    )
  }

  private scheduleVerify(entry: Supervised): void {
    scheduleSupervisedVerify(entry, this.schedule, () => this.trigger(entry, { source: 'verify' }))
  }

  private trigger(entry: Supervised, trigger: Trigger): void {
    if (this.supervised.get(entry.key) !== entry || (this.suspended && trigger === 'heartbeat')) {
      return
    }
    noteSupervisedExit(entry, trigger, this.now())
    if (entry.busy) {
      // An exit or a re-verify outranks a heartbeat.
      if (entry.pending === null || trigger !== 'heartbeat') {
        entry.pending = trigger
      }
      return
    }
    entry.busy = true
    void this.run(entry, trigger)
      .catch((error: unknown) => console.warn(`[wsl] liveness of ${entry.distro} failed:`, error))
      .finally(() => {
        entry.busy = false
        const next = entry.pending
        entry.pending = null
        if (next) {
          this.trigger(entry, next)
        }
      })
  }

  private async run(entry: Supervised, trigger: Trigger): Promise<void> {
    const generation = entry.generation
    let running = await this.deps.readRunning(livenessRunningTarget(entry, trigger))
    if (entry.generation !== generation) {
      return
    }
    if (isWatchOrHolderExit(trigger) && confirmsRunning(running, entry.key)) {
      // Stopping distros can still appear running; exec into one could boot it again (E9).
      const current = (): boolean => entry.generation === generation
      running = await settleExitedDistroRunning(entry, this.deps, current, this.now, this.schedule)
      if (!current()) {
        return
      }
    }
    if (trigger === 'heartbeat' && entry.watch?.proving() && confirmsRunning(running, entry.key)) {
      await ensureHolderQuietly(this.deps.ensureHolder, entry.distro)
      this.scheduleHeartbeat(entry)
      return
    }
    const evidence: WslLivenessEvidence = {
      trigger: trigger === 'heartbeat' ? { source: 'verify' } : trigger,
      running:
        running.status === 'confirmed'
          ? { status: 'confirmed', running: confirmsRunning(running, entry.key) }
          : { status: 'unavailable' },
      expected: entry.expected
    }
    const connection = this.deps.manager.get(entry.distro)
    await gatherWslLivenessEvidence(evidence, {
      readIdentity: () => this.deps.readIdentity(entry.distro, connection?.pid ?? null),
      probePort: () => probeWhaledPort(entry, connection, (held) => this.attachWatch(entry, held))
    })
    if (entry.generation === generation) {
      await this.act(entry, classifyWslWhaledLiveness(evidence))
    }
  }

  private async act(entry: Supervised, verdict: WslLivenessVerdict): Promise<void> {
    switch (verdict.kind) {
      case 'live': {
        entry.verifyStreak = 0
        forgetRefusalOnceWhaledProven(entry)
        const connection = this.deps.manager.get(entry.distro)
        if (!entry.watch && connection) {
          await this.attachWatch(entry, connection)
        }
        if (entry.state !== 'ready') {
          this.publish(entry, { state: 'ready', census: null })
        }
        await ensureHolderQuietly(this.deps.ensureHolder, entry.distro)
        this.scheduleHeartbeat(entry)
        return
      }
      case 'unverifiable':
        // Lost contact is not death; retain surviving watches and recheck.
        if (entry.state !== 'unverifiable') {
          this.publish(entry, {
            state: 'unverifiable',
            reason: verdict.reason,
            terminals: 'unverifiable'
          })
        }
        this.scheduleVerify(entry)
        return
      case 'distro-stopped':
        return this.onDistroStopped(entry)
      case 'distro-restarted':
      case 'whaled-exited': {
        const { kind } = verdict
        const publish = (status: WslWhaledConnectionStatus) => this.publish(entry, status)
        const recover = () => this.recover(entry, kind)
        return settleSupervisedExit(entry, kind === 'distro-restarted', this.deps, publish, recover)
      }
    }
  }

  private onDistroStopped(entry: Supervised): Promise<void> {
    const publish = (status: WslWhaledConnectionStatus) => this.publish(entry, status)
    const verify = () => this.trigger(entry, { source: 'verify' })
    return retireStoppedSupervised(entry, this.deps, publish, verify)
  }

  private async recover(entry: Supervised, reason: WslWhaledRecoveryReason): Promise<void> {
    const generation = entry.generation
    const context = supervisedRecoveryContext(entry, this.deps, {
      now: this.now,
      schedule: this.schedule,
      publish: (status) => this.publish(entry, status),
      // A read `wsl --terminate` killed returns before its stop note: arm re-proves the distro runs.
      arm: (connection) => this.arm(entry, connection, this.deps.assertStillRunning)
    })
    const gated = await recoverWslWhaled(context, reason)
    if (gated && entry.generation === generation) {
      await this.act(entry, gated)
    } else if (entry.state === 'failed' && entry.generation === generation) {
      // Each dial into the dead server's bridge spawns wsl.exe; the next connect relistens.
      await this.deps.manager.retireListener(entry.distro)
    }
  }
}
