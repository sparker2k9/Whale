import { wslDistroHolderKey } from '../discovery/wsl-distro-holder-record'
import type { WslWhaledHostTarget } from './wsl-whaled-host-target'

const WSL_WHALED_ENVIRONMENT_ID_PREFIX = 'wsl:'

/** Every registered WSL host's environment id. */
export function defaultWslWhaledEnvironmentId(distro: string): string {
  return `${WSL_WHALED_ENVIRONMENT_ID_PREFIX}${wslDistroHolderKey(distro)}`
}

/** Synchronous, for callers that only hold an environment id. */
export function isWslWhaledEnvironmentId(environmentId: string): boolean {
  return environmentId.startsWith(WSL_WHALED_ENVIRONMENT_ID_PREFIX)
}

/** The deploy target for a distro; an explicit environment id or label wins. */
export function wslWhaledHostTarget(
  distro: string,
  options: { environmentId?: string; label?: string }
): WslWhaledHostTarget {
  return {
    kind: 'wsl',
    id: options.environmentId ?? defaultWslWhaledEnvironmentId(distro),
    distro,
    label: options.label ?? distro
  }
}
