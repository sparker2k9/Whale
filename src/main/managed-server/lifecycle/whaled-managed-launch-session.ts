import type { WhaledManagedRestartResult } from '../../../shared/remote-runtime/whaled-lifecycle/whaled-managed-runtime'
import {
  whaledLaunchSshSessionProbeCommand,
  parseWhaledLaunchSshSession,
  recordsWhaledLaunchSshSession,
  type WhaledLaunchSshSession
} from '../install/whaled-launch-ssh-session'
import { withManagedWhaledLifecycle } from './whaled-managed-lifecycle'
import {
  managedWhaledInstallDir,
  managedWhaledSlot,
  requireManagedWhaledEnvironment,
  requireManagedWhaledInfrastructure,
  resolveLinkedWhaledContext
} from './whaled-managed-runtime-context'
import { resolveWhaledRemoteContext } from '../install/whaled-remote-context'

import { rebuildWhaledManagedTunnel } from './whaled-managed-tunnel'
import { wakeStoppedManagedWhaled } from './whaled-managed-wake'
import { whaledSlotDir } from '../activation/whaled-recovery-slot'
import { execWhaledRemote } from '../install/whaled-remote-runtime-control'
import { collectManagedTerminalCensus } from './whaled-terminal-census-client'
import { updateTerminalCounts } from '../activation/whaled-fenced-stop'
import { stopIdleWhaledForRestart } from './whaled-idle-restart-stop'
import { englishTranslate } from '../../../shared/i18n/english-translate'
import { getRuntimeDesktopSurface } from '../../runtime/construction/runtime-desktop-surface'

export async function readManagedWhaledLaunchSshSession(
  userDataPath: string,
  environmentId: string
): Promise<WhaledLaunchSshSession> {
  const { deployment } = await requireManagedWhaledEnvironment(userDataPath, environmentId)
  const { connectionManager, targetStore } = requireManagedWhaledInfrastructure()
  const target = targetStore.getTarget(deployment.sshTargetId)
  // Background checks must not reconnect hosts the user left.
  const connection =
    target && connectionManager.getState(target.id)?.status === 'connected'
      ? (connectionManager.getConnection(target.id) ?? null)
      : null
  if (!target || !connection) {
    return 'unverifiable'
  }
  const context = await resolveWhaledRemoteContext(target, connection)
  if (!recordsWhaledLaunchSshSession(context.host)) {
    return 'not-applicable'
  }
  const active = context.activationRecord.active
  if (!active) {
    return 'not-recorded'
  }
  return parseWhaledLaunchSshSession(
    await execWhaledRemote(
      { conn: context.connection, host: context.host },
      whaledLaunchSshSessionProbeCommand(
        context.host,
        managedWhaledInstallDir(context, active),
        context.userDataDir
      )
    )
  )
}

/** Restart only without terminals: surviving daemons retain the old SSH-session attribution. */
export async function restartManagedWhaledEnvironment(
  userDataPath: string,
  selector: string
): Promise<WhaledManagedRestartResult> {
  return await withManagedWhaledLifecycle(
    userDataPath,
    selector,
    async ({ environment, deployment }) => {
      const context = await resolveLinkedWhaledContext(environment, deployment)
      if (!context.activationRecord.active) {
        const translate = getRuntimeDesktopSurface().translateNotification ?? englishTranslate
        return {
          outcome: 'not-restarted',
          reason: translate(
            'settings.recoverServer.errors.noActivatedServer',
            'This host has no activated Whale server.'
          )
        }
      }
      const counts = updateTerminalCounts((options) =>
        collectManagedTerminalCensus(
          userDataPath,
          environment,
          context.activationRecord,
          undefined,
          options
        )
      )
      // Reject live terminals before waiting for the host lock.
      const census = await counts.countFirst()
      if (census.liveSessions !== 0) {
        return {
          outcome: 'terminals-running',
          liveSessions: census.liveSessions,
          liveRelays: census.liveRelays
        }
      }
      const slot = managedWhaledSlot(context, deployment.remotePort)
      const stopped = await stopIdleWhaledForRestart(slot, counts)
      if (stopped.state === 'terminals-running') {
        return {
          outcome: 'terminals-running',
          liveSessions: stopped.liveSessions,
          liveRelays: stopped.liveRelays
        }
      }
      if (stopped.state === 'kept') {
        return { outcome: 'not-restarted', reason: stopped.reason }
      }
      // Wake even when daemon retirement failed: the stopped server cannot serve clients.
      const wake = await wakeStoppedManagedWhaled(slot)
      if (wake.outcome !== 'started' && wake.outcome !== 'serving') {
        const translate = getRuntimeDesktopSurface().translateNotification ?? englishTranslate
        return {
          outcome: 'not-restarted',
          reason:
            wake.outcome === 'recovery-refused'
              ? wake.reason
              : translate(
                  'settings.recoverServer.errors.stoppedButDidNotStart',
                  'This host’s Whale server stopped but did not start again ({{outcome}}); reconnect to start it.',
                  { outcome: wake.outcome }
                )
        }
      }
      // Restart may bind a different port than the existing forward.
      await rebuildWhaledManagedTunnel(userDataPath, environment.id)
      const dir = whaledSlotDir(slot, stopped.version)
      if (stopped.state === 'daemon-kept') {
        // A retained daemon keeps old attribution, so preserve the warning.
        return { outcome: 'not-restarted', reason: stopped.reason }
      }
      const session = parseWhaledLaunchSshSession(
        await execWhaledRemote(
          slot,
          whaledLaunchSshSessionProbeCommand(slot.host, dir, slot.userDataDir)
        )
      )
      if (session === 'exited') {
        const translate = getRuntimeDesktopSurface().translateNotification ?? englishTranslate
        return {
          outcome: 'not-restarted',
          reason: translate(
            'settings.recoverServer.errors.restartedEndedSshSession',
            'This host’s Whale server restarted, but its terminals still belong to an SSH session that has ended: its terminal daemon was still running, or this connection opens a new SSH session for each command. Turn on SSH connection reuse for this host if it is off, then restart again.'
          )
        }
      }
      return { outcome: 'restarted', environmentId: environment.id }
    }
  )
}
