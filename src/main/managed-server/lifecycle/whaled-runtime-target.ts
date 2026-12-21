import type { NodeRuntimeTarget } from '../../../shared/node-runtime/node-runtime-pin'
import { resolveWhaledDeploymentTargetFacts } from '../install/whaled-deployment-target'
import { WhaledHostUnsupportedError } from '../../whaled/diagnostics/whaled-host-unavailable'
import type { WhaledHostTransport } from '../install/whaled-host-transport'
import { pinnedRuntimeTargetForHost } from '../install/pinned-runtime-host-target'
import type { RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'

/** Lets a caller that knows the host kind add its own fix; the message is the one SSH shows. */
export class WhaledHostGlibcUnsupportedError extends WhaledHostUnsupportedError {
  constructor(target: string, glibc: string) {
    super(`No Whale runtime supports ${target} with glibc ${glibc}.`)
  }
}

export async function resolveWhaledRuntimeTarget(options: {
  conn: WhaledHostTransport
  host: RemoteHostPlatform
  signal?: AbortSignal
  exec?: (command: string) => Promise<string>
}): Promise<NodeRuntimeTarget> {
  const facts = await resolveWhaledDeploymentTargetFacts(options)
  const target = pinnedRuntimeTargetForHost(facts)
  if (!target) {
    const glibc = facts.glibc ? `${facts.glibc.major}.${facts.glibc.minor}` : 'unknown'
    throw new WhaledHostGlibcUnsupportedError(facts.target, glibc)
  }
  return target
}
