// Proof-rig entry only, never built into a release: the server entry plus the updater wiring that
// production startup does not have yet. P12 moves this registration into the real entry.
import process from 'node:process'
import { WHALED_MANAGED_ACTIVATION_ROOT_ENV } from '../../../../shared/remote-runtime/serve-supervisor/whaled-managed-launch-env'
import { resolveUserDataPath } from '../../host-runtime/whaled-app-paths'
import { setWhaledBeforeStartHook } from '../../serve-startup/whaled-command-startup'
import { configureWhaledRemoteUpdaterForLaunch } from '../whaled-remote-updater-eligibility'

setWhaledBeforeStartHook((launch) =>
  configureWhaledRemoteUpdaterForLaunch(
    {
      platform: process.platform,
      arch: process.arch,
      supervisorOwned: launch.supervisorOwned,
      managed: Boolean(process.env[WHALED_MANAGED_ACTIVATION_ROOT_ENV])
    },
    {
      userDataPath: resolveUserDataPath(),
      installRoot: launch.installRoot,
      getShutdownTrigger: launch.getShutdownTrigger
    }
  )
)
// After the registration: the entry starts the server as it loads.
void import('../../main')
