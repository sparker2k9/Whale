import type { WhaledProfileStateAuthoritySelection } from '../../../shared/remote-runtime/whaled-distribution/whaled-health-types'

/** Exclude paths, profile IDs and serialized state from fleet telemetry. */
export type { WhaledProfileStateAuthoritySelection }

type WhaledProfileStateTelemetrySink = (line: string) => void

export function formatWhaledProfileStateAuthoritySelected(
  selection: WhaledProfileStateAuthoritySelection
): string {
  // Select fields explicitly so structural typing cannot leak extra runtime data.
  return `[whaled-telemetry] ${JSON.stringify({
    event: 'profile_state_authority_selected',
    backend: selection.backend,
    classification: selection.classification,
    authority_mode: selection.authority_mode,
    runtime: selection.runtime,
    migrated: selection.migrated
  })}`
}

/** Use stderr without desktop dependencies; telemetry failures must not block serving. */
export function emitWhaledProfileStateAuthoritySelected(
  selection: WhaledProfileStateAuthoritySelection,
  sink: WhaledProfileStateTelemetrySink = (line) => console.error(line)
): void {
  try {
    sink(formatWhaledProfileStateAuthoritySelected(selection))
  } catch {}
}
