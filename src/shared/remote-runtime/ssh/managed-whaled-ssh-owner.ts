import type { SshTarget, SshTargetOwner } from './ssh-types'

/** The runtime id phase-3 builds wrote into `owner` before the fence moved to `whaledFence`. */
const LEGACY_MANAGED_WHALED_RUNTIME_ID_PREFIX = 'managed-whaled:'

/** The managed Whale server this host serves, or null for a direct SSH host. */
export function getManagedWhaledFenceEnvironmentId(
  target: Pick<SshTarget, 'whaledFence'> | undefined
): string | null {
  return target?.whaledFence?.environmentId || null
}

/** Every server id a managed-host claim names: its fence and any unfinished setup. */
export function getManagedWhaledClaimEnvironmentIds(
  target: Pick<SshTarget, 'whaledFence' | 'whaledProvisioning'>
): string[] {
  return [target.whaledFence?.environmentId, target.whaledProvisioning?.requestId].filter(
    (id): id is string => id !== undefined
  )
}

/** Reads a legacy `owner` fence, only to migrate it to `whaledFence` on load. */
export function getLegacyManagedWhaledOwnerEnvironmentId(
  owner: SshTargetOwner | undefined
): string | null {
  if (!owner?.runtimeId.startsWith(LEGACY_MANAGED_WHALED_RUNTIME_ID_PREFIX)) {
    return null
  }
  return owner.runtimeId.slice(LEGACY_MANAGED_WHALED_RUNTIME_ID_PREFIX.length) || null
}

export function isEphemeralRuntimeSshOwner(owner: SshTargetOwner | undefined): boolean {
  return (
    owner?.type === 'on-demand-runtime' && getLegacyManagedWhaledOwnerEnvironmentId(owner) === null
  )
}

/** Every VM a recipe makes shares its label, so the runtime id keeps their server names unique. */
export function managedWhaledServerName(target: Pick<SshTarget, 'label' | 'owner'>): string {
  const runtimeId = isEphemeralRuntimeSshOwner(target.owner) ? target.owner?.runtimeId : undefined
  return runtimeId ? `${target.label} VM ${runtimeId.slice(-8)}` : target.label
}

/** Refusal for a new desktop automation on a host whose managed Whale server owns its automations. */
export function moveProjectToManagedHostFirst(host: string): string {
  return `Move this project to ${host} first.`
}
