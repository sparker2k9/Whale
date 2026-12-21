import type { WhaledManagedDeferral } from '../../../shared/remote-runtime/whaled-lifecycle/whaled-managed-runtime'
import type { WhaledActivationRecord } from '../activation/whaled-activation-record'

type RecordedDeferral = WhaledManagedDeferral & { deferredAt: string }

/** Which activation a host is on: a version alone repeats when a host moves away and back. */
export type WhaledIncumbent = Pick<WhaledActivationRecord, 'active' | 'activatedAt'>

type StoredDeferral = RecordedDeferral & {
  /** The host's activation when the deferral was recorded. */
  incumbentAtDeferral: WhaledIncumbent
}

const deferrals = new Map<string, StoredDeferral>()

export function recordManagedWhaledUpdateDeferral(
  environmentId: string,
  deferral: WhaledManagedDeferral,
  incumbent: WhaledIncumbent,
  now = new Date()
): void {
  deferrals.set(environmentId, {
    ...deferral,
    deferredAt: now.toISOString(),
    incumbentAtDeferral: { active: incumbent.active, activatedAt: incumbent.activatedAt }
  })
}

export function clearManagedWhaledUpdateDeferral(environmentId: string): void {
  deferrals.delete(environmentId)
}

/** Forget a deferral once the host's activation moves, since it described a host state that is gone
 *  (builds of one release differ only by an unorderable content hash, #38400), or once its candidate
 *  is the build the host runs, since nothing is left to update. */
export function currentManagedWhaledUpdateDeferral(
  environmentId: string,
  incumbent: WhaledIncumbent
): RecordedDeferral | null {
  const stored = deferrals.get(environmentId)
  if (!stored) {
    return null
  }
  const { incumbentAtDeferral, ...deferral } = stored
  if (
    incumbent.active === deferral.candidateVersion ||
    incumbentAtDeferral.active !== incumbent.active ||
    incumbentAtDeferral.activatedAt !== incumbent.activatedAt
  ) {
    clearManagedWhaledUpdateDeferral(environmentId)
    return null
  }
  return deferral
}
