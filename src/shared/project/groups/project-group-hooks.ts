import type {
  WhaleHooks,
  RepoHookSettings,
  SetupRunPolicy
} from '../../workspace-setup/whale-yaml-hook-types'
import type { SetupConfig } from '../../workspace-setup/hooks/whale-hook-setup-config'
export type GroupHookCheckResult = {
  status?: 'ok' | 'error'
  hasHooks: boolean
  hooks: WhaleHooks | null
  mayNeedUpdate: boolean
  unavailable?: 'wsl-distro-stopped' | 'wsl-distro-unverifiable'
  hookSettings?: RepoHookSettings
  setupRunPolicy: SetupRunPolicy
  setupConfig: SetupConfig | null
}
