import { resolveEnvironment } from '../../../shared/remote-runtime/host-store/runtime-environment-store'
import type { WhaledManagedServing } from './whaled-managed-serving'
import { verifyManagedTunnelServing } from './whaled-managed-tunnel'

/** Return unverifiable on failures rather than throwing. */
export function verifyWhaledManagedServing(
  userDataPath: string,
  selector: string
): Promise<WhaledManagedServing> {
  return Promise.resolve()
    .then(async () => verifyManagedTunnelServing(await resolveEnvironment(userDataPath, selector)))
    .catch((error: unknown) => ({ state: 'unverifiable', detail: String(error) }))
}
