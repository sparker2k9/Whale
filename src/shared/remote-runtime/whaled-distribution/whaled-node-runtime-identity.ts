import { NODE_RUNTIME_PIN } from '../../node-runtime/node-runtime-pin'
import type { WhaledPreflightRuntimeIdentity } from './whaled-profile-preflight'

/** What a Node slot's candidate must report: the pinned runtime, never a host Node. */
export const WHALED_NODE_RUNTIME_IDENTITY: WhaledPreflightRuntimeIdentity = {
  runtime: 'node',
  runtimeVersion: NODE_RUNTIME_PIN.version
}
