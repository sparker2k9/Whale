import { randomUUID } from 'node:crypto'
import {
  isWhaleSessionId,
  type WhaleSessionId
} from '../../../../shared/agent-session/identity/whale-session-address'
import type { AgentProviderKey } from '../../identity/agent-provider-key'
import type {
  AgentIdentityClient,
  AgentIdentityLookup
} from '../../identity/agent-identity-worker-client'
import { AgentHookServerAgentIdentities } from '../server-agent-identities'

/** An identity store held in memory: one stable id per key and store path, answered
 *  asynchronously, with no worker thread or file. */
export class MemoryAgentIdentityClient implements AgentIdentityClient {
  private readonly ids = new Map<string, WhaleSessionId>()

  async identify(path: string, key: AgentProviderKey): Promise<AgentIdentityLookup> {
    const keyString = JSON.stringify([path, key])
    const id = this.ids.get(keyString) ?? `${key.agent}_${randomUUID()}`
    if (!isWhaleSessionId(id)) {
      return undefined
    }
    this.ids.set(keyString, id)
    return { id }
  }

  async has(path: string, whaleSessionId: string): Promise<boolean> {
    const pathPrefix = JSON.stringify([path]).slice(0, -1)
    return [...this.ids].some(([key, id]) => id === whaleSessionId && key.startsWith(pathPrefix))
  }

  async providerKeyOf(
    path: string,
    whaleSessionId: string
  ): Promise<{ key: AgentProviderKey | null }> {
    const linked = [...this.ids].find(([keyString, id]) => {
      return id === whaleSessionId && keyString.startsWith(JSON.stringify([path]).slice(0, -1))
    })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: map keys are JSON.stringify([path, key]) written above.
    return { key: linked ? (JSON.parse(linked[0]) as [string, AgentProviderKey])[1] : null }
  }

  async idsOfProviderSession(path: string, providerSessionId: string): Promise<WhaleSessionId[]> {
    const pathPrefix = JSON.stringify([path]).slice(0, -1)
    return [...this.ids]
      .filter(
        ([keyString]) =>
          keyString.startsWith(pathPrefix) &&
          keyString.includes(`"providerSessionId":${JSON.stringify(providerSessionId)}`)
      )
      .map(([, id]) => id)
  }

  readonly isRetiring = false

  retired(): Promise<void> {
    return Promise.resolve()
  }

  dispose(): void {}
}

// Hook-server suites run from source, where the identity worker has no built entry; the worker's
// own suites cover it. Every hook-server owner these suites start gets an in-memory store.
Reflect.set(
  AgentHookServerAgentIdentities.prototype,
  'createAgentIdentityClient',
  () => new MemoryAgentIdentityClient()
)
