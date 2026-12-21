import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { WHALED_CLI_PACKAGE_FILENAME } from '../../../shared/remote-runtime/whaled-distribution/whaled-artifacts'
import {
  setAppEnvironment,
  type AppEnvironment
} from '../../../shared/app-lifecycle/app-environment'
import { createNodeServiceEnvironment } from '../../backend/node-service-environment'
import { setSecretStore } from '../../../shared/secure-storage/secret-store'
import { resolveWhaledInstallRoot, resolveWhaledPath } from './whaled-app-paths'
import { getWhaledCliLauncherPath } from '../serve-startup/whaled-cli-launcher'
import { createWhaledSecretStore, type WhaledSecretStore } from '../credentials/whaled-secret-store'
import { setSpeechServiceFactories } from '../../speech/speech-runtime-service'
import { whaledSpeechServiceFactories } from './whaled-speech-services'
import { enableOsTrustForWhaleRequests } from '../../network/node-system-ca'

let quitRegisteredHandlers = (): void => {}

export function runWhaledQuitHandlers(): void {
  quitRegisteredHandlers()
}

function createNodeAppEnvironment(): AppEnvironment {
  const host = createNodeServiceEnvironment({
    getPath: resolveWhaledPath,
    getAppPath: () => resolveWhaledInstallRoot(),
    getVersion: () => process.env.WHALE_VERSION ?? '0.0.0-whaled',
    isPackaged: () => true,
    getCliLauncherPath: getWhaledCliLauncherPath
  })
  quitRegisteredHandlers = host.runQuitHandlers
  return host.environment
}

let whaledSecretStore: WhaledSecretStore | null = null

export async function prepareWhaledSecretStore(
  keyDir: string,
  userDataPath: string
): Promise<boolean> {
  if (!whaledSecretStore) {
    throw new Error('whaled_secret_store_not_installed — call installWhaledHostAdapters() first')
  }
  return whaledSecretStore.prepare({ keyDir, userDataPath })
}

/** Stamp the bundle’s own release so inherited desktop versions cannot misidentify this server. */
export function stampWhaledAppVersion(installRoot: () => string = resolveWhaledInstallRoot): void {
  let version: unknown
  try {
    const path = join(installRoot(), ...WHALED_CLI_PACKAGE_FILENAME.split('/'))
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'))
    version = parsed && typeof parsed === 'object' && 'version' in parsed ? parsed.version : null
  } catch {
    return
  }
  if (typeof version === 'string' && version.length > 0) {
    process.env.WHALE_APP_VERSION = version
  }
}

export function installWhaledHostAdapters(): void {
  enableOsTrustForWhaleRequests()
  stampWhaledAppVersion()
  setAppEnvironment(createNodeAppEnvironment())
  whaledSecretStore = createWhaledSecretStore()
  setSecretStore(whaledSecretStore)
  setSpeechServiceFactories(whaledSpeechServiceFactories)
}
