/** Files the standalone server and its `whale serve --supervise` parent exchange across a cutover. */
import { join } from 'node:path'
import type { WhaledHealth } from '../whaled-distribution/whaled-health-types'

export const WHALED_REMOTE_DIRNAME = '.whale-remote'
export const WHALED_PENDING_ACTIVATION_FILENAME = 'whaled-pending-activation.json'
export const WHALED_UPDATE_NOTICE_FILENAME = 'whaled-update-notice.json'

/** Version-stable slot files; a newer tarball's full manifest is unknown to an older supervisor. */
export const WHALED_TARBALL_CORE_ARTIFACTS: readonly string[] = [
  'whaled.js',
  'whaled-server.js',
  'out/cli/index.js',
  'out/package.json',
  'daemon-entry.js',
  '.version',
  '.runtime-node'
]

/** Version-stable slot files for standalone Bun server tarballs (zero pinned Node). */
export const WHALED_STANDALONE_TARBALL_CORE_ARTIFACTS: readonly string[] = [
  'whaled',
  'bin/whale-terminal-host',
  'bin/whale-sidecar',
  'bin/journal-file-lock',
  'out/cli/index.js',
  'out/package.json',
  'daemon-entry.js',
  '.version',
  '.build-hash'
]

type WhaledServerTarballIdentity = { appVersion: string; whaledVersion: string; target: string }

export type WhaledServerTarballManifest =
  | (WhaledServerTarballIdentity & { runtime: 'node'; nodeVersion: string })
  | (WhaledServerTarballIdentity & { runtime: 'standalone-bun' })

export type WhaledPendingActivationIntent = {
  schemaVersion: 1
  candidateVersion: string
  candidateAppVersion: string
  buildHash: string
  fromVersion: string
  requestedAt: string
  incumbentPid: number
}

/** Left by the supervisor for whichever server runs next, so a client waiting on `targetVersion` learns it failed. */
export type WhaledUpdateFailureNotice = {
  schemaVersion: 1
  failurePhase: 'install'
  targetVersion: string
  message: string
  failedAt: string
}

export function whaledPendingActivationPath(userDataPath: string): string {
  return join(userDataPath, WHALED_REMOTE_DIRNAME, WHALED_PENDING_ACTIVATION_FILENAME)
}

export function whaledUpdateNoticePath(userDataPath: string): string {
  return join(userDataPath, WHALED_REMOTE_DIRNAME, WHALED_UPDATE_NOTICE_FILENAME)
}

/** Parses the tarball's `VERSION` file; null means it is not one this build understands. */
export function parseWhaledServerTarballManifest(raw: string): WhaledServerTarballManifest | null {
  const fields = new Map<string, string>()
  for (const line of raw.split(/\r?\n/u)) {
    const match = /^(\S+)\s+(\S.*)$/u.exec(line.trim())
    if (match) {
      // A repeated key is ambiguous about which build this is.
      if (fields.has(match[1])) {
        return null
      }
      fields.set(match[1], match[2].trim())
    }
  }
  const appVersion = fields.get('whale')
  const whaledVersion = fields.get('whaled')
  const target = fields.get('target')
  const nodeVersion = fields.get('node')
  const runtime = fields.get('runtime')
  if (!appVersion || !whaledVersion || !target) {
    return null
  }
  if (runtime === undefined && nodeVersion) {
    return { runtime: 'node', appVersion, whaledVersion, target, nodeVersion }
  }
  return runtime === 'standalone-bun' && nodeVersion === undefined
    ? { runtime, appVersion, whaledVersion, target }
    : null
}

function parseRecord(raw: string): Map<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? new Map(Object.entries(parsed))
      : null
  } catch {
    return null
  }
}

function text(fields: Map<string, unknown>, key: string, pattern = /\S/u): string | null {
  const value = fields.get(key)
  return typeof value === 'string' && pattern.test(value) ? value : null
}

export function parseWhaledPendingActivationIntent(
  raw: string
): WhaledPendingActivationIntent | null {
  const fields = parseRecord(raw)
  if (!fields || fields.get('schemaVersion') !== 1) {
    return null
  }
  const candidateVersion = text(fields, 'candidateVersion', /^\d+\.\d+\.\d+\+[a-f0-9]{12}$/u)
  const candidateAppVersion = text(fields, 'candidateAppVersion')
  const buildHash = text(fields, 'buildHash', /^[a-f0-9]{16}$/u)
  const fromVersion = text(fields, 'fromVersion')
  const requestedAt = text(fields, 'requestedAt')
  const incumbentPid = fields.get('incumbentPid')
  if (
    !candidateVersion ||
    !candidateAppVersion ||
    !buildHash ||
    !fromVersion ||
    !requestedAt ||
    typeof incumbentPid !== 'number' ||
    !Number.isSafeInteger(incumbentPid) ||
    incumbentPid <= 0
  ) {
    return null
  }
  return {
    schemaVersion: 1,
    candidateVersion,
    candidateAppVersion,
    buildHash,
    fromVersion,
    requestedAt,
    incumbentPid
  }
}

/** Set on a foreground server child whose supervisor holds its IPC channel: losing it stops the child. */
export const WHALE_SERVE_SUPERVISOR_IPC_ENV = 'WHALE_SERVE_SUPERVISOR_IPC'
/** Names the cutover a candidate belongs to; it serves nothing until that cutover commits. */
export const WHALE_SERVE_CANDIDATE_TXN_ENV = 'WHALE_SERVE_CANDIDATE_TXN'
export const WHALED_SUPERVISOR_IPC_VERSION = '1'
const SUPERVISOR_MESSAGE_TYPE = 'whale:serve-supervisor'

/** What this build's preflight declares about itself as an update candidate. */
export const WHALED_CANDIDATE_COMMIT_PROOF = {
  supervisorIpc: WHALED_SUPERVISOR_IPC_VERSION,
  heldIngress: true
} as const

/** False for a build that would serve, or take agent work, before its cutover commits. */
export function whaledCandidateAwaitsCommit(
  proof: { supervisorIpc: string; heldIngress: boolean } | undefined
): boolean {
  return proof?.supervisorIpc === WHALED_SUPERVISOR_IPC_VERSION && proof.heldIngress
}

/** What a bound candidate proves privately to its supervisor before any client can see it. */
export type WhaledCandidateBound = {
  pid: number
  runtimeId: string
  boundEndpoint: string | null
  health: WhaledHealth
}

/** `arm` lets the candidate take the profile, `bound` reports it, `commit` lets it serve. */
export type WhaledSupervisorMessage = { type: typeof SUPERVISOR_MESSAGE_TYPE; txn: string } & (
  | { kind: 'arm' | 'commit' }
  | { kind: 'bound'; bound: WhaledCandidateBound }
)

export function whaledSupervisorMessage(
  txn: string,
  body: { kind: 'arm' | 'commit' } | { kind: 'bound'; bound: WhaledCandidateBound }
): WhaledSupervisorMessage {
  return { type: SUPERVISOR_MESSAGE_TYPE, txn, ...body }
}

/** Null for anything not addressed to this cutover, so a stale or foreign message cannot advance it. */
export function parseWhaledSupervisorMessage(
  value: unknown,
  txn: string
): WhaledSupervisorMessage | null {
  if (typeof value !== 'object' || value === null) {
    return null
  }
  const fields = new Map<string, unknown>(Object.entries(value))
  if (fields.get('type') !== SUPERVISOR_MESSAGE_TYPE || fields.get('txn') !== txn) {
    return null
  }
  const kind = fields.get('kind')
  if (kind === 'arm' || kind === 'commit') {
    return whaledSupervisorMessage(txn, { kind })
  }
  const bound = fields.get('bound')
  if (kind !== 'bound' || typeof bound !== 'object' || bound === null) {
    return null
  }
  const {
    pid,
    runtimeId,
    boundEndpoint,
    health
  }: Partial<Record<keyof WhaledCandidateBound, unknown>> = bound
  if (
    typeof pid !== 'number' ||
    typeof runtimeId !== 'string' ||
    (boundEndpoint !== null && typeof boundEndpoint !== 'string') ||
    typeof health !== 'object' ||
    health === null
  ) {
    return null
  }
  return whaledSupervisorMessage(txn, {
    kind: 'bound',
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: evaluateWhaledActivation validates every health field it trusts before a commit.
    bound: { pid, runtimeId, boundEndpoint, health: health as WhaledHealth }
  })
}
