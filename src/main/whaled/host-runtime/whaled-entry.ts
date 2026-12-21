import process from 'node:process'
import { startBackendCore } from '../../backend/core-runtime'
import { resolveUserDataPath } from './whaled-app-paths'
import { prepareWhaledCliLauncher } from '../serve-startup/whaled-cli-launcher'
import { installWhaledHostAdapters, runWhaledQuitHandlers } from './whaled-host-adapters'
import { prepareWhaledSecretStoreAndMigrate } from '../credentials/whaled-secret-store-startup'
import type { WhaledHandle, WhaledOptions } from '../serve-startup/whaled-start-contract'
import { stampRuntimeSourceEnv } from '../../../shared/remote-runtime/host-catalog/runtime-source-env'
import { WHALE_SERVE_SUPERVISED_ENV } from '../../../shared/remote-runtime/serve-supervisor/serve-supervised-terminal-durability'
import { trackManagedProviderRelayOwnership } from '../../provider-relay/provider-relay-ownership'

/** Resolve after transport readiness publishes the desktop-compatible serve payload. */
export async function startWhaled(options: WhaledOptions = {}): Promise<WhaledHandle> {
  installWhaledHostAdapters()
  trackManagedProviderRelayOwnership()
  // Worker-row writers read the boot id synchronously; prime it before any worker starts.
  void import('../../system/system-boot').then(({ readSystemBootId }) => readSystemBootId())
  // Inherited terminal identity must not fence whaled’s CLI children to the launching desktop.
  stampRuntimeSourceEnv(process.env, null)
  const userDataPath = resolveUserDataPath()
  // Override inherited data roots so CLI-shared Codex homes resolve on this host.
  process.env.WHALE_USER_DATA_PATH = userDataPath
  return startBackendCore({
    userDataPath,
    supervised: process.env[WHALE_SERVE_SUPERVISED_ENV] === '1',
    options,
    prepareCliLauncher: prepareWhaledCliLauncher,
    prepareSecrets: prepareWhaledSecretStoreAndMigrate,
    runQuitHandlers: runWhaledQuitHandlers
  })
}
