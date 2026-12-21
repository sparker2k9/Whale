import { startWhaled } from '../host-runtime/whaled-entry'
import process from 'node:process'
import { WHALED_MANAGED_ACTIVATION_ROOT_ENV } from '../../../shared/remote-runtime/serve-supervisor/whaled-managed-launch-env'
import { WHALE_SERVE_SUPERVISED_ENV } from '../../../shared/remote-runtime/serve-supervisor/serve-supervised-terminal-durability'
import { resolveWhaledInstallRoot, resolveUserDataPath } from '../host-runtime/whaled-app-paths'
import { configureWhaledRemoteUpdaterForLaunch } from '../updates/whaled-remote-updater-eligibility'
import { WHALED_USAGE, parseArgs } from './whaled-command-arguments'
import {
  installWhaledShutdownSignals,
  type WhaledShutdownTrigger
} from '../host-lifecycle/whaled-lifecycle'
import { installWhaledProcessErrorGuards } from '../host-lifecycle/whaled-process-error-guards'
import { installWhaledStopRequestListeners } from '../host-lifecycle/managed-stop/whaled-stop-request-listener'
import { prepareWhaledManagedStop } from '../host-lifecycle/managed-stop/whaled-managed-stop-admission'
import { WHALED_MANAGED_STOP_PREPARE_DEADLINE_MS } from '../host-lifecycle/managed-stop/whaled-stop-deadlines'
import { stopWhaledAfterStartup } from '../host-lifecycle/whaled-stop-after-startup'
import { takeWhaledSupervisorChannel } from '../host-lifecycle/whaled-supervisor-channel'
import { bindWhaledIdleShutdown } from '../host-lifecycle/idle-exit/whaled-managed-idle-exit-host'

export type WhaledLaunch = {
  /** A supervisor that performs cutovers holds this server's IPC channel. */
  supervisorOwned: boolean
  installRoot: string
  getShutdownTrigger: () => WhaledShutdownTrigger | null
}

const defaultBeforeStart = (launch: WhaledLaunch): Promise<unknown> =>
  configureWhaledRemoteUpdaterForLaunch(
    {
      platform: process.platform,
      arch: process.arch,
      supervisorOwned: launch.supervisorOwned,
      supervised: process.env[WHALE_SERVE_SUPERVISED_ENV] === '1',
      managed: Boolean(process.env[WHALED_MANAGED_ACTIVATION_ROOT_ENV])
    },
    {
      userDataPath: resolveUserDataPath(),
      installRoot: launch.installRoot,
      getShutdownTrigger: launch.getShutdownTrigger
    }
  )

let beforeStart: ((launch: WhaledLaunch) => Promise<unknown>) | null = defaultBeforeStart

/** Runs once before the runtime starts, so RPC never serves without it. */
export function setWhaledBeforeStartHook(hook: typeof beforeStart): void {
  beforeStart = hook
}

export async function main(argv: string[] = process.argv.slice(2)): Promise<void> {
  const options = parseArgs(argv)
  if (options.help) {
    console.log(WHALED_USAGE)
    return
  }
  // A supervised child must be stoppable by its supervisor before it can take the profile.
  const supervisor = takeWhaledSupervisorChannel()
  if (supervisor.owned && !process.connected) {
    console.error('whaled: the supervisor is already gone; not starting')
    process.exit(1)
  }
  await supervisor.armed().catch((error: unknown) => {
    console.error(`whaled: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  })
  const installRoot = resolveWhaledInstallRoot()
  let shutdownTrigger: WhaledShutdownTrigger | null = null
  await beforeStart?.({
    supervisorOwned: supervisor.owned,
    installRoot,
    getShutdownTrigger: () => shutdownTrigger
  }).catch((error: unknown) => {
    console.warn('[whaled] A launch hook failed; starting without it', error)
  })
  // Fire-and-forget startup work can reject before its first await completes.
  installWhaledProcessErrorGuards(() => shutdownTrigger)
  const startup = startWhaled(options)
  const requestShutdown = installWhaledShutdownSignals(() => stopWhaledAfterStartup(startup))
  shutdownTrigger = requestShutdown
  const handle = await startup
  // Stop requests must name the runtime/instance established by startup.
  installWhaledStopRequestListeners(
    (managedStop) =>
      requestShutdown(
        'stop request',
        undefined,
        0,
        managedStop
          ? {
              run: (signal) =>
                prepareWhaledManagedStop(managedStop, undefined, undefined, undefined, signal),
              deadlineMs: WHALED_MANAGED_STOP_PREPARE_DEADLINE_MS
            }
          : undefined
      ),
    {
      installRoot,
      managedStop: handle.managedStop
    }
  )
  bindWhaledIdleShutdown(requestShutdown)
}
