import type {
  AiVaultAgent,
  AiVaultScanIssue,
  AiVaultSession
} from '../../../../shared/ai-vault/contracts/ai-vault-types'
import { extractString } from '../../../../shared/text/trimmed-string'
import { splitWorktreeIdForFilesystem } from '../../../../shared/worktree/id'
import type { TranscriptMessage } from '../../transcripts/session-transcript-consumers'

export type WhaleJournalDiscoveryRow = {
  sessionId: string
  nativeId: string | null
  agent: AiVaultAgent
  cwd: string | null
  mtimeMs: number
  lastSequence: number
}

export type WhaleJournalDiscoverValue = {
  rows: WhaleJournalDiscoveryRow[]
  issues: AiVaultScanIssue[]
}

export type WhaleJournalCaptureResume = {
  afterSequence: number
  prefixHash: string
}

export type WhaleJournalCaptureValue = {
  session: AiVaultSession | null
  messages: TranscriptMessage[]
  mode: 'append' | 'replace'
  committedSequence: number
  prefixHash?: string
}

export type WhaleJournalDiscoverRequest = {
  id: number
  kind: 'whaleJournalDiscover'
  dbPath: string
  folderWorkspacePathsById?: Readonly<Record<string, string>>
}

export type WhaleJournalParseRequest = {
  id: number
  kind: 'whaleJournalParse'
  dbPath: string
  whaleSessionId: string
  platform: NodeJS.Platform
  fullFirstUserPrompt?: boolean
  folderWorkspacePathsById?: Readonly<Record<string, string>>
}

export type WhaleJournalCaptureRequest = {
  id: number
  kind: 'whaleJournalCapture'
  dbPath: string
  whaleSessionId: string
  platform: NodeJS.Platform
  folderWorkspacePathsById?: Readonly<Record<string, string>>
  resume?: WhaleJournalCaptureResume
}

export type WhaleJournalSqliteRequest =
  | WhaleJournalDiscoverRequest
  | WhaleJournalParseRequest
  | WhaleJournalCaptureRequest

export type WhaleJournalSqliteResponse =
  | {
      id: number
      ok: true
      kind: 'whaleJournalDiscover'
      value: WhaleJournalDiscoverValue
      maxSnapshotMs?: number
    }
  | {
      id: number
      ok: true
      kind: 'whaleJournalParse'
      value: AiVaultSession | null
      maxSnapshotMs?: number
    }
  | {
      id: number
      ok: true
      kind: 'whaleJournalCapture'
      value: WhaleJournalCaptureValue
      maxSnapshotMs?: number
    }
  | { id: number; ok: false; error: string; maxSnapshotMs?: number }

export function isWhaleJournalSqliteRequest(request: {
  kind: string
}): request is WhaleJournalSqliteRequest {
  return (
    request.kind === 'whaleJournalDiscover' ||
    request.kind === 'whaleJournalParse' ||
    request.kind === 'whaleJournalCapture'
  )
}

export function resolveWhaleJournalRecordCwd(
  launchDirectory: string | null,
  workspaceId: string | null,
  workspaceKind: string | null,
  folderWorkspacePathsById?: Readonly<Record<string, string>>
): string | null {
  if (launchDirectory) {
    return launchDirectory
  }
  if (!workspaceId) {
    return null
  }
  if (workspaceKind === 'folder') {
    return extractString(folderWorkspacePathsById?.[workspaceId])
  }
  return splitWorktreeIdForFilesystem(workspaceId)?.worktreePath ?? null
}
