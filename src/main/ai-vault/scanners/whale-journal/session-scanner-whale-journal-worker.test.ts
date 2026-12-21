import { expect, it } from 'vitest'
import type { AiVaultScanIssue } from '../../../../shared/ai-vault/contracts/ai-vault-types'
import { inProcessWorker } from '../../../worker-threads/in-process-worker.test-fixture'
import type { WhaleJournalSqliteRequest } from './whale-journal-sqlite-protocol'
import { WhaleJournalSqliteWorkerClient } from './session-scanner-whale-journal-worker'

const dbPath = '/state/whale-journal.sqlite'

async function discoverIssues(
  workerFactory: ConstructorParameters<typeof WhaleJournalSqliteWorkerClient>[0]['workerFactory']
): Promise<AiVaultScanIssue[]> {
  const client = new WhaleJournalSqliteWorkerClient({ workerFactory, log: () => {} })
  const issues: AiVaultScanIssue[] = []
  try {
    expect(await client.discover({ dbPath, issues })).toEqual([])
  } finally {
    client.dispose()
  }
  return issues
}

// kind 'scope' + the db path keep the journal's indexed sessions from being evicted on a failed read.
it('reports a journal worker that cannot start under the Whale journal code, scoped to the database', async () => {
  const issues = await discoverIssues(() => {
    throw new Error('spawn refused')
  })
  expect(issues).toHaveLength(1)
  expect(issues[0]).toMatchObject({
    agent: 'devin',
    kind: 'scope',
    path: dbPath,
    messageCode: 'whaleJournalScannerUnavailable'
  })
  expect(issues[0].messageDetail).toBeUndefined()
})

it('reports a failed journal discover under the Whale journal code with the verbatim detail', async () => {
  const issues = await discoverIssues(
    inProcessWorker((request: WhaleJournalSqliteRequest) => ({
      id: request.id,
      ok: true,
      kind: 'whaleJournalParse',
      value: null
    })).factory
  )
  expect(issues).toHaveLength(1)
  expect(issues[0]).toMatchObject({
    agent: 'devin',
    kind: 'scope',
    path: dbPath,
    messageCode: 'whaleJournalScanIncomplete',
    messageDetail: 'Unexpected Whale journal discover response.'
  })
})
