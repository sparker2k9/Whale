import { useCallback, useSyncExternalStore } from 'react'
import {
  readHostWhaleUpdateState,
  subscribeHostWhaleUpdate,
  subscribeHostWhaleUpdates,
  type HostWhaleUpdate
} from './host-whale-update'

/** The version a restart the phone asked for is heading to, while the computer is away. */
export function useHostWhaleRestartingTo(key: string): string | null {
  const restartingTo = (): string | null => {
    const entry = readHostWhaleUpdateState(key).entry
    return entry?.phase === 'restarting' ? entry.targetVersion : null
  }
  return useSyncExternalStore(useKeySubscription(key), restartingTo, restartingTo)
}

/** The keys among these whose update passes `due`, joined by newlines: a string, so only a change in
 *  that set re-renders. */
export function useDueHostWhaleUpdateKeys(
  keys: readonly string[],
  due: (update: HostWhaleUpdate) => boolean
): string {
  const dueKeys = (): string => keys.filter((key) => due(readHostWhaleUpdateState(key))).join('\n')
  return useSyncExternalStore(subscribeHostWhaleUpdates, dueKeys, dueKeys)
}

export function useHostWhaleUpdate(key: string): HostWhaleUpdate {
  const snapshot = (): HostWhaleUpdate => readHostWhaleUpdateState(key)
  return useSyncExternalStore(useKeySubscription(key), snapshot, snapshot)
}

function useKeySubscription(key: string): (listener: () => void) => () => void {
  return useCallback((listener: () => void) => subscribeHostWhaleUpdate(key, listener), [key])
}
