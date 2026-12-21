import {
  WHALE_ACCOUNT_APPROVE_IN_BROWSER_RUNTIME_CAPABILITY,
  WHALE_ACCOUNT_SERVER_SIGN_IN_RUNTIME_CAPABILITY
} from '../../shared/whale-account-runtime-capabilities'
import type { WhaleServerSignIn } from './whale-server-sign-in'

export type WhaleServerSignInSource = WhaleServerSignIn | (() => Promise<WhaleServerSignIn>)

let installedSource: WhaleServerSignInSource | null = null
let resolvedInstance: WhaleServerSignIn | null = null
let loadingPromise: Promise<WhaleServerSignIn | null> | null = null
let generation = 0

/** One account per host process; the runtime advertises the capability only once installed. */
export function installWhaleServerSignIn(server: WhaleServerSignInSource | null): void {
  generation += 1
  resolvedInstance?.dispose()
  resolvedInstance = typeof server === 'function' ? null : server
  installedSource = server
  loadingPromise = null
}

export function getWhaleServerSignIn(): WhaleServerSignIn | null {
  return resolvedInstance
}

export function resolveWhaleServerSignIn(): Promise<WhaleServerSignIn | null> {
  if (resolvedInstance) {
    return Promise.resolve(resolvedInstance)
  }
  const source = installedSource
  if (!source) {
    return Promise.resolve(null)
  }
  if (typeof source !== 'function') {
    resolvedInstance = source
    return Promise.resolve(source)
  }
  if (!loadingPromise) {
    const loadGeneration = generation
    const loading = source()
      .then((instance) => {
        if (generation !== loadGeneration) {
          instance.dispose()
          return resolvedInstance
        }
        resolvedInstance = instance
        return instance
      })
      .catch((error) => {
        if (loadingPromise === loading) {
          loadingPromise = null
        }
        throw error
      })
    loadingPromise = loading
  }
  return loadingPromise
}

export function hasWhaleServerSignInInstalled(): boolean {
  return installedSource !== null
}

/** Only a host that installed its account sign-in can be signed in by a client. */
export function whaleAccountRuntimeCapabilities(): string[] {
  return installedSource
    ? [
        WHALE_ACCOUNT_SERVER_SIGN_IN_RUNTIME_CAPABILITY,
        WHALE_ACCOUNT_APPROVE_IN_BROWSER_RUNTIME_CAPABILITY
      ]
    : []
}
