// Always report available to prevent plaintext fallback; throw on seal/unseal when the key is unavailable.
import type { SecretStore } from '../../../shared/secure-storage/secret-store'
import { sweepStaleRecordStaging } from './whaled-secret-key-record'
import {
  whaledSecretStatePath,
  resolveState,
  type WhaledSecretStorePrepareOptions,
  type StoreState
} from './whaled-secret-key-resolution'
import { openWhaledSecret, sealWhaledSecret } from './whaled-secret-sealing'
import { describeWhaledHostKeyGap } from './whaled-secret-protection-gap'

export type WhaledSecretStore = SecretStore & {
  prepare(options: WhaledSecretStorePrepareOptions): Promise<boolean>
}

export function createWhaledSecretStore(
  log: (message: string) => void = (message) => console.warn(message)
): WhaledSecretStore {
  let state: StoreState = { kind: 'pending' }
  const readyKey = (): Buffer => {
    if (state.kind === 'ready') {
      return state.key
    }
    throw new Error(
      state.kind === 'unavailable'
        ? state.message
        : 'whaled_secret_store_not_prepared — the headless secret store has not loaded its key yet'
    )
  }
  return {
    isEncryptionAvailable: () => state.kind !== 'plaintext',
    encryptString: (plainText) => sealWhaledSecret(readyKey(), plainText),
    decryptString: (cipher) => openWhaledSecret(readyKey(), cipher),
    describeProtectionGap: () => {
      switch (state.kind) {
        case 'ready':
          return state.gap
        case 'unavailable':
          return state.message
        case 'plaintext':
          return state.reason
        case 'pending':
          return "Whale's headless server has not loaded its credential key yet."
      }
    },
    describeSealing: () => {
      switch (state.kind) {
        case 'ready':
          return { kind: 'host-key', warning: state.gap ?? describeWhaledHostKeyGap(false) }
        case 'unavailable':
          return { kind: 'none', reason: state.message }
        case 'plaintext':
          return { kind: 'none', reason: state.reason }
        case 'pending':
          return {
            kind: 'none',
            reason: "Whale's headless server has not loaded its credential key yet."
          }
      }
    },
    async prepare(next) {
      sweepStaleRecordStaging(whaledSecretStatePath(next))
      state = await resolveState(next, log)
      return state.kind === 'ready'
    }
  }
}
