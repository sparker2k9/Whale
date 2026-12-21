/** Desktop main publishes managed-server actions for runtime RPC; headless hosts without a registry advertise none. */
import type {
  WhaledManagedPastLiveTerminals,
  WhaledManagedCancelStopResult,
  WhaledManagedDeployResult,
  WhaledManagedForgetResult,
  WhaledManagedRecoveryResult,
  WhaledManagedRollbackResult,
  WhaledManagedRuntimeStatus,
  WhaledManagedStopResult
} from '../../../../shared/remote-runtime/whaled-lifecycle/whaled-managed-runtime'

export type ManagedServerActions = {
  /** `terminalCensus: false` reports terminals as uncounted instead of asking the server. */
  status: (
    selector: string,
    options?: { terminalCensus?: boolean }
  ) => Promise<WhaledManagedRuntimeStatus>
  update: (
    selector: string,
    force: boolean,
    pastLiveTerminals?: WhaledManagedPastLiveTerminals,
    /** With force, accepts that terminals whaled runs itself end when the census cannot count them. */
    endInProcessTerminals?: boolean
  ) => Promise<WhaledManagedDeployResult>
  rollback: (selector: string) => Promise<WhaledManagedRollbackResult>
  /** `acceptChangedState` restores the snapshot over state a rejected build changed. */
  recover: (selector: string, acceptChangedState?: boolean) => Promise<WhaledManagedRecoveryResult>
  stop: (selector: string) => Promise<WhaledManagedStopResult>
  cancelStop: (selector: string) => Promise<WhaledManagedCancelStopResult>
  forget: (selector: string) => Promise<WhaledManagedForgetResult>
  /** Forget only while another saved entry still manages the same server. */
  forgetRedundant: (selector: string) => Promise<WhaledManagedForgetResult>
}

let registered: ManagedServerActions | null = null

export function registerManagedServerActions(actions: ManagedServerActions | null): void {
  registered = actions
}

export function getManagedServerActions(): ManagedServerActions | null {
  return registered
}
