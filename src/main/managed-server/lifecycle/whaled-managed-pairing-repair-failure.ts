export const WHALED_PAIRING_REPAIR_FAILED_CODE = 'whaled_pairing_repair_failed'

export class WhaledManagedPairingRepairFailedError extends Error {
  readonly code = WHALED_PAIRING_REPAIR_FAILED_CODE
  constructor(reason: string) {
    super(
      `${WHALED_PAIRING_REPAIR_FAILED_CODE}: the Whale server on this host no longer accepts this ` +
        `computer, and Whale couldn't pair with it again over SSH: ${reason}. Nothing on the host ` +
        `was stopped; its terminals can't be verified until Whale pairs again. Connect again to retry.`
    )
    this.name = 'WhaledManagedPairingRepairFailedError'
  }
}
