import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { spawnWorkerThread } from '../../../worker-threads/worker-thread-spawn'
import type * as WhaleJournalWorker from './session-scanner-whale-journal-worker'

let client: WhaleJournalWorker.WhaleJournalSqliteWorkerClient | null = null

/** Mock factory body: route the journal worker API to a real reader thread running the source entry. */
export function realWhaleJournalWorker(
  actual: typeof WhaleJournalWorker
): typeof WhaleJournalWorker {
  const require = createRequire(import.meta.url)
  const loader = require.resolve('tsx/cjs')
  const entry = resolve('src/main/foreign-sqlite-readers/foreign-sqlite-reader-entry.ts')
  const current = () => {
    client ??= new actual.WhaleJournalSqliteWorkerClient({
      workerFactory: () =>
        spawnWorkerThread(`require(${JSON.stringify(loader)}); require(${JSON.stringify(entry)})`, {
          name: 'whale-foreign-sqlite-reader',
          eval: true,
          execArgv: ['--conditions=whale-source']
        })
    })
    return client
  }
  return {
    ...actual,
    getWhaleJournalSqliteClient: async () => current(),
    discoverWhaleJournalRowsViaWorker: (args) => current().discover(args),
    parseWhaleJournalSessionViaWorker: (args) => current().parse(args),
    captureWhaleJournalSessionViaWorker: (args) => current().capture(args)
  }
}

export function disposeRealWhaleJournalWorker(): void {
  client?.dispose()
  client = null
}
