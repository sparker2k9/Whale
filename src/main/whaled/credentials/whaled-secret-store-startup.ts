import { join } from 'node:path'
import { prepareWhaledSecretStore } from '../host-runtime/whaled-host-adapters'

export async function prepareWhaledSecretStoreAndMigrate(userDataPath: string): Promise<void> {
  const { getSecretStore } = await import('../../../shared/secure-storage/secret-store')
  const { reportSecretProtectionGap } = await import('../../host/secret-protection-report')
  const { migratePlaintextCredentials, whaledCredentialRoot } =
    await import('./whaled-plaintext-credential-migration')
  // Keep sealing keys outside disposable WHALE_USER_DATA roots.
  if (await prepareWhaledSecretStore(whaledCredentialRoot(), userDataPath)) {
    await migratePlaintextCredentials(getSecretStore())
  }
  reportSecretProtectionGap({ dataFile: join(userDataPath, 'whale-data.json') })
}
