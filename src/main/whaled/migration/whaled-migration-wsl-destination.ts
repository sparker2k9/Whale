// In-place WSL moves require the desktop-launched whaled in the source distro to own the unchanged paths.
import type { WhaledMigrationManifestSource } from '../../../shared/whaled-migration/whaled-migration-manifest'
import { isWhaledMigrationLocalWslSource } from '../../../shared/whaled-migration/whaled-migration-source-kind'
import { isWslHostWhaledProcess } from '../../wsl/filesystem/wsl-guest-windows-drive-path'
import { WHALED_WSL_DISTRO_GUID_ENV } from '../../../shared/remote-runtime/serve-supervisor/whaled-server-launch-env'

export const WHALED_MIGRATION_SOURCE_NOT_THIS_HOST = 'whaled_migration_source_not_this_host'

export function servesLocalWslMigrationSource(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): boolean {
  return isWslHostWhaledProcess(env, platform)
}

// E2E hosts stand in for a WSL host's whaled; a real one is identified by isWslHostWhaledProcess.
export const WHALE_E2E_WSL_MOVE_DESTINATION_ENV = 'WHALE_E2E_WSL_MOVE_DESTINATION'

/**
 * Whether this host is a WSL move's destination: it installs moved panes' terminal history and
 * serves their stored scrollback. Every other host keeps that wire surface off.
 */
export function servesWslMovedPaneHistory(env: NodeJS.ProcessEnv = process.env): boolean {
  return isWslHostWhaledProcess(env) || env[WHALE_E2E_WSL_MOVE_DESTINATION_ENV] === '1'
}

export function assertWhaledMigrationSourceServedHere(
  source: WhaledMigrationManifestSource,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): void {
  if (!isWhaledMigrationLocalWslSource(source)) {
    return
  }
  // WSL distro names and their UNC forms are case-insensitive.
  const distro = env.WSL_DISTRO_NAME?.trim().toLowerCase()
  if (!servesLocalWslMigrationSource(env, platform) || distro !== source.distro.toLowerCase()) {
    throw new Error(WHALED_MIGRATION_SOURCE_NOT_THIS_HOST)
  }
  // Re-registering a distro reuses its name, not its files; require its registry ID when supplied.
  const guid = env[WHALED_WSL_DISTRO_GUID_ENV]?.trim().toLowerCase()
  if (source.distroGuid !== undefined && guid !== source.distroGuid.toLowerCase()) {
    throw new Error(WHALED_MIGRATION_SOURCE_NOT_THIS_HOST)
  }
}
