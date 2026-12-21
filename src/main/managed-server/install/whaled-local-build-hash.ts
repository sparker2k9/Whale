import { join } from 'node:path'
import { hashWhaledLauncher } from '../../../shared/remote-runtime/whaled-distribution/whaled-build-identity'
import { WHALED_LAUNCHER_FILENAME } from '../../../shared/remote-runtime/whaled-distribution/whaled-artifacts'

export function computeLocalWhaledBuildHash(localWhaledDir: string): string {
  return hashWhaledLauncher(join(localWhaledDir, WHALED_LAUNCHER_FILENAME))
}
