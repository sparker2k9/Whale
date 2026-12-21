import type {
  AiVaultScanIssue,
  AiVaultSession
} from '../../../../shared/ai-vault/contracts/ai-vault-types'
import { aiVaultScanIssueText } from '../../../../shared/ai-vault/scanning/ai-vault-scan-issue-copy'
import { errorMessage } from '../../../../shared/errors/error-message'
import { locateForeignSqliteReaderEntry } from '../../../foreign-sqlite-readers/foreign-sqlite-reader-entry-path'
import {
  recordLongJournalReadSnapshot,
  type JournalReadSnapshotOwner
} from '../../../native-chat/agent-session-journal/journal-read-snapshot-span'
import { WorkerThreadRequestQueue } from '../../../worker-threads/worker-thread-request-queue'
import { spawnWorkerThread } from '../../../worker-threads/worker-thread-spawn'
import type { WorkerThreadFactory } from '../../../worker-threads/worker-thread-transport'
import { asRecord } from '../../parsing/session-record-fields'
import { parseOpenCodeSqliteCaptureValue } from '../opencode/reader-transport/session-scanner-opencode-sqlite-worker-response'
import type {
  WhaleJournalCaptureResume,
  WhaleJournalCaptureValue,
  WhaleJournalDiscoveryRow,
  WhaleJournalSqliteRequest,
  WhaleJournalSqliteResponse
} from './whale-journal-sqlite-protocol'

const DISCOVER_TIMEOUT_MS = 30_000
const PARSE_TIMEOUT_MS = 15_000
const CAPTURE_TIMEOUT_MS = 30_000
const IDLE_TEARDOWN_MS = 30_000
const MAX_CONSECUTIVE_DEATHS = 3

class WhaleJournalWorkerUnavailableError extends Error {}

export class WhaleJournalSqliteWorkerClient {
  private readonly requests: WorkerThreadRequestQueue<
    WhaleJournalSqliteRequest,
    WhaleJournalSqliteResponse
  >

  constructor(options: {
    workerFactory: WorkerThreadFactory
    log?: (message: string) => void
    idleTeardownMs?: number
  }) {
    const log = options.log ?? ((message: string) => console.warn(message))
    this.requests = new WorkerThreadRequestQueue({
      factory: options.workerFactory,
      idleTeardownMs: options.idleTeardownMs ?? IDLE_TEARDOWN_MS,
      queueCap: {
        maxQueuedCalls: 64,
        describeFull: () => 'Whale journal SQLite reader queue is full.'
      },
      maxConsecutiveDeaths: MAX_CONSECUTIVE_DEATHS,
      createUnavailableError: (message) => new WhaleJournalWorkerUnavailableError(message),
      describeTimeout: (ms) => `Whale journal SQLite worker timed out after ${ms}ms`,
      describeExit: (code) => `Whale journal SQLite worker exited with code ${code}`,
      describeCrashLoop: (lastError) =>
        `Whale journal SQLite worker crashed repeatedly; skipping remaining sessions (${lastError})`,
      onUnavailable: (err) =>
        log(
          `Whale journal SQLite worker unavailable; skipping journal history. ${errorMessage(err)}`
        )
    })
  }

  async discover(args: {
    dbPath: string
    folderWorkspacePathsById?: Readonly<Record<string, string>>
    issues: AiVaultScanIssue[]
    signal?: AbortSignal
  }): Promise<WhaleJournalDiscoveryRow[]> {
    try {
      const response = await this.dispatch(
        (id) => ({
          id,
          kind: 'whaleJournalDiscover',
          dbPath: args.dbPath,
          ...(args.folderWorkspacePathsById
            ? { folderWorkspacePathsById: args.folderWorkspacePathsById }
            : {})
        }),
        DISCOVER_TIMEOUT_MS,
        args.signal
      )
      if (response.kind !== 'whaleJournalDiscover') {
        throw new Error('Unexpected Whale journal discover response.')
      }
      args.issues.push(...response.value.issues)
      return response.value.rows
    } catch (err) {
      if (args.signal?.aborted) {
        throw err
      }
      args.issues.push({
        agent: 'devin',
        kind: 'scope',
        path: args.dbPath,
        ...(err instanceof WhaleJournalWorkerUnavailableError
          ? aiVaultScanIssueText('whaleJournalScannerUnavailable')
          : aiVaultScanIssueText('whaleJournalScanIncomplete', { detail: errorMessage(err) }))
      })
      return []
    }
  }

  async parse(args: {
    dbPath: string
    whaleSessionId: string
    platform: NodeJS.Platform
    fullFirstUserPrompt?: boolean
    folderWorkspacePathsById?: Readonly<Record<string, string>>
    signal?: AbortSignal
  }): Promise<AiVaultSession | null> {
    const response = await this.dispatch(
      (id) => ({
        id,
        kind: 'whaleJournalParse',
        dbPath: args.dbPath,
        whaleSessionId: args.whaleSessionId,
        platform: args.platform,
        ...(args.fullFirstUserPrompt ? { fullFirstUserPrompt: true } : {}),
        ...(args.folderWorkspacePathsById
          ? { folderWorkspacePathsById: args.folderWorkspacePathsById }
          : {})
      }),
      PARSE_TIMEOUT_MS,
      args.signal
    )
    if (response.kind !== 'whaleJournalParse') {
      throw new Error('Unexpected Whale journal parse response.')
    }
    return response.value
  }

  async capture(args: {
    dbPath: string
    whaleSessionId: string
    platform: NodeJS.Platform
    folderWorkspacePathsById?: Readonly<Record<string, string>>
    resume?: WhaleJournalCaptureResume
    signal?: AbortSignal
  }): Promise<WhaleJournalCaptureValue> {
    const response = await this.dispatch(
      (id) => ({
        id,
        kind: 'whaleJournalCapture',
        dbPath: args.dbPath,
        whaleSessionId: args.whaleSessionId,
        platform: args.platform,
        ...(args.folderWorkspacePathsById
          ? { folderWorkspacePathsById: args.folderWorkspacePathsById }
          : {}),
        ...(args.resume ? { resume: args.resume } : {})
      }),
      CAPTURE_TIMEOUT_MS,
      args.signal
    )
    if (response.kind !== 'whaleJournalCapture') {
      throw new Error('Unexpected Whale journal capture response.')
    }
    return parseWhaleJournalCaptureValue(response.value)
  }

  dispose(): void {
    this.requests.dispose()
  }

  private async dispatch(
    buildRequest: (id: number) => WhaleJournalSqliteRequest,
    timeoutMs: number,
    signal?: AbortSignal
  ): Promise<Extract<WhaleJournalSqliteResponse, { ok: true }>> {
    let requestKind: WhaleJournalSqliteRequest['kind'] = 'whaleJournalDiscover'
    const response = await this.requests.dispatch(
      (id) => {
        const request = buildRequest(id)
        requestKind = request.kind
        return request
      },
      timeoutMs,
      signal
    )
    if (response.maxSnapshotMs !== undefined) {
      const owner: JournalReadSnapshotOwner =
        requestKind === 'whaleJournalDiscover'
          ? 'ai-vault-discover'
          : requestKind === 'whaleJournalParse'
            ? 'ai-vault-parse'
            : 'ai-vault-capture'
      recordLongJournalReadSnapshot(owner, response.maxSnapshotMs, requestKind)
    }
    if (!response.ok) {
      throw new Error(response.error)
    }
    return response
  }
}

let sharedClient: Promise<WhaleJournalSqliteWorkerClient> | null = null
let reportedMissingBundle = false

export function getWhaleJournalSqliteClient(): Promise<WhaleJournalSqliteWorkerClient> {
  if (sharedClient) {
    return sharedClient
  }
  const pending = locateForeignSqliteReaderEntry(__dirname).then((workerPath) => {
    if (!workerPath && sharedClient === pending) {
      sharedClient = null
    }
    if (workerPath) {
      reportedMissingBundle = false
    }
    return new WhaleJournalSqliteWorkerClient({
      ...(workerPath ? {} : { log: reportMissingBundleOnce }),
      workerFactory: () => {
        if (!workerPath) {
          throw new Error(`Whale journal SQLite worker entry not found under ${__dirname}`)
        }
        return spawnWorkerThread(workerPath, { name: 'whale-foreign-sqlite-reader' })
      }
    })
  })
  sharedClient = pending
  return pending
}

function reportMissingBundleOnce(message: string): void {
  if (!reportedMissingBundle) {
    reportedMissingBundle = true
    console.warn(message)
  }
}

export async function discoverWhaleJournalRowsViaWorker(args: {
  dbPath: string
  folderWorkspacePathsById?: Readonly<Record<string, string>>
  issues: AiVaultScanIssue[]
  signal?: AbortSignal
}): Promise<WhaleJournalDiscoveryRow[]> {
  return (await getWhaleJournalSqliteClient()).discover(args)
}

export async function parseWhaleJournalSessionViaWorker(args: {
  dbPath: string
  whaleSessionId: string
  platform: NodeJS.Platform
  fullFirstUserPrompt?: boolean
  folderWorkspacePathsById?: Readonly<Record<string, string>>
  signal?: AbortSignal
}): Promise<AiVaultSession | null> {
  return (await getWhaleJournalSqliteClient()).parse(args)
}

export async function captureWhaleJournalSessionViaWorker(args: {
  dbPath: string
  whaleSessionId: string
  platform: NodeJS.Platform
  folderWorkspacePathsById?: Readonly<Record<string, string>>
  resume?: WhaleJournalCaptureResume
  signal?: AbortSignal
}): Promise<WhaleJournalCaptureValue> {
  return (await getWhaleJournalSqliteClient()).capture(args)
}

function parseWhaleJournalCaptureValue(value: unknown): WhaleJournalCaptureValue {
  const { session, messages } = parseOpenCodeSqliteCaptureValue(value)
  const record = asRecord(value)
  return {
    session,
    messages,
    mode: record?.mode === 'append' ? 'append' : 'replace',
    committedSequence: typeof record?.committedSequence === 'number' ? record.committedSequence : 0,
    ...(typeof record?.prefixHash === 'string' && record.prefixHash.length > 0
      ? { prefixHash: record.prefixHash }
      : {})
  }
}
