import type { WhaledManagedRefusal } from './whaled-managed-runtime'
import type { WhaledDaemonRetirementVerdict } from './whaled-stop-request'

export type WhaledDecommissionResult =
  | {
      outcome: 'decommissioned'
      version: string
      /** The daemon's fate: `retired`, or kept with its terminals (`live`/`unverifiable`). */
      retirement: WhaledDaemonRetirementVerdict
    }
  | WhaledManagedRefusal
