import type { Store } from '../../loading-store/store'
import {
  listWhaledMigrationSourceCutovers,
  setWhaledMigrationJournalChangeListener
} from '../cutover-journals/whaled-migration-cutover-journal'

export function installWhaledMigrationScrollbackRetention(
  userDataPath: string,
  store: Pick<Store, 'syncWhaledMigrationScrollbackRetention'>
): void {
  const sync = (path: string): void => {
    try {
      // Retain bytes until durable commit/abort; closed tabs must still upload on retry.
      const pending = listWhaledMigrationSourceCutovers(path).filter(
        (cutover) => cutover.phase === 'source-fenced' || cutover.phase === 'destination-staged'
      )
      store.syncWhaledMigrationScrollbackRetention(pending.map((cutover) => cutover.manifest))
    } catch (error) {
      // An unreadable journal keeps whatever is held; releasing on a guess could lose bytes.
      console.warn('[whaled-migration] Could not sync scrollback retention:', error)
    }
  }
  setWhaledMigrationJournalChangeListener(sync)
  sync(userDataPath)
}
