import type { SshTarget } from '../../../shared/remote-runtime/ssh/ssh-types'
import type { WhaledManagedServing } from './whaled-managed-serving'

// Kept apart from whaled-managed-serving so boot can install it without loading the managed stack.
export type ManagedWhaledStartListener = {
  starting: (target: SshTarget) => void
  /** Unverifiable results include the reason and log tail. */
  settled: (target: SshTarget, environmentId: string, serving: WhaledManagedServing) => void
}

let startListener: ManagedWhaledStartListener | null = null

export function setManagedWhaledStartListener(listener: ManagedWhaledStartListener | null): void {
  startListener = listener
}

export function getManagedWhaledStartListener(): ManagedWhaledStartListener | null {
  return startListener
}
