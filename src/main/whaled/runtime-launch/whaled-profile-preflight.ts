import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { preflightProfileStateRuntime } from '../../persistence/profile-state/startup/profile-state-runtime-preflight'
import {
  WHALED_RECORD_STARTUP_QUALIFICATION_ENV,
  WHALED_STARTUP_PREFLIGHT_FLAG,
  WHALED_PROFILE_PREFLIGHT_TIMEOUT_MS,
  parseWhaledProfilePreflight,
  whaledProfilePreflightResponseSchema,
  type WhaledPreflightRuntimeIdentity,
  type WhaledProfilePreflightResponse
} from '../../../shared/remote-runtime/whaled-distribution/whaled-profile-preflight'
import { readWhaledArtifactIdentity } from '../artifact-slots/whaled-artifact-identity'
import { WHALED_EXIT_CONFIGURATION } from '../serve-startup/whaled-configuration-exit'
import {
  WHALED_SERVER_ENTRY_FILENAME,
  WHALED_VERSION_FILENAME
} from '../../../shared/remote-runtime/whaled-distribution/whaled-artifacts'
import { WHALED_CANDIDATE_COMMIT_PROOF } from '../../../shared/remote-runtime/serve-supervisor/whaled-supervised-update-handoff'
import { WHALED_NODE_RUNTIME_IDENTITY } from '../../../shared/remote-runtime/whaled-distribution/whaled-node-runtime-identity'
import { isBunCompiledExecutable } from '../../../shared/runtime/bun-compiled-executable'
import { deleteEnvKeys } from '../../../shared/runtime/install-sibling-require'
import { runProcess } from '@whale/process-host'
import { preflightWhaledNativeRuntime } from '../native-runtime/whaled-runtime-native-preflight'
import { whaledCompileCacheEnv } from './whaled-compile-cache'
import {
  consumeWhaledStartupQualification,
  discardWhaledStartupQualification,
  isQualifiableWhaledSlot,
  whaledStartupQualificationKey,
  whaledStartupQualificationUnchangedBy,
  recordWhaledStartupQualification
} from './whaled-startup-qualification'
import {
  isRunningAsBundledWhaledRuntime,
  WhaledBundledRuntimeError,
  resolveBundledWhaledSlot
} from './whaled-bundled-runtime'

let pendingQualification: { directory: string; key: string } | null = null
// The last marker write; recording fails open, so it never rejects.
let markerRecording: Promise<void> = Promise.resolve()

/** Qualify packaged startup before touching profile indexes, data-root locks or imports. */
export async function preflightBundledWhaledStartup(): Promise<boolean> {
  const directory = resolveBundledWhaledSlot()
  if (!isRunningAsBundledWhaledRuntime(directory)) {
    return false
  }
  const identity = await readInstalledVersion(directory)
  // Windows' child also proves the process identity table, which depends on host services.
  const key =
    process.platform === 'win32' || !(await isQualifiableWhaledSlot(directory))
      ? null
      : await whaledStartupQualificationKey(directory, identity).catch(() => null)
  if (key && (await consumeWhaledStartupQualification(directory, key))) {
    pendingQualification = { directory, key }
    return true
  }
  try {
    await runStartupPreflightChild(directory, identity)
  } catch (error) {
    if (key) {
      await discardWhaledStartupQualification(directory)
    }
    throw error
  }
  pendingQualification = key ? { directory, key } : null
  return false
}

/** node-pty failed to load at spawn: the next launch must re-probe and report why. */
export async function discardBundledWhaledStartupQualification(): Promise<void> {
  pendingQualification = null
  // A record still renaming its marker into place would recreate it after an earlier unlink.
  await markerRecording
  const directory = resolveBundledWhaledSlot()
  if (process.platform !== 'win32' && (await isQualifiableWhaledSlot(directory))) {
    await discardWhaledStartupQualification(directory)
  }
}

/** A launch whose node-pty probe did not pass must not let the next one skip either probe. */
export function forgetBundledWhaledStartupQualification(): void {
  pendingQualification = null
}

function currentWhaledPreflightRuntimeIdentity(): WhaledPreflightRuntimeIdentity {
  return isBunCompiledExecutable()
    ? { runtime: 'bun', runtimeVersion: process.versions.bun ?? process.versions.node }
    : WHALED_NODE_RUNTIME_IDENTITY
}

async function runStartupPreflightChild(directory: string, identity: string): Promise<void> {
  const nonce = randomUUID()
  const compiled = isBunCompiledExecutable()
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    WHALE_BACKGROUND_LAUNCH: '1',
    ...whaledCompileCacheEnv(directory)
  }
  if (compiled) {
    deleteEnvKeys(env, ['BUN_BE_BUN', 'BUN_OPTIONS'])
  }
  // Keep disposable SQLite ownership and native state out of the serving process.
  const result = await runProcess({
    program: process.execPath,
    args: compiled
      ? [WHALED_STARTUP_PREFLIGHT_FLAG, nonce]
      : [join(directory, WHALED_SERVER_ENTRY_FILENAME), WHALED_STARTUP_PREFLIGHT_FLAG, nonce],
    // Reuse the serving runtime code cache for this identical bundle.
    env,
    timeoutMs: WHALED_PROFILE_PREFLIGHT_TIMEOUT_MS,
    maxOutputBytes: 64 * 1024,
    terminationBarrier: true
  })
  if (result.code !== 0 || result.timedOut || result.outputTruncated) {
    const Failure = result.code === WHALED_EXIT_CONFIGURATION ? WhaledBundledRuntimeError : Error
    throw new Failure(`The bundled Whale runtime failed readiness: ${result.stderr}`)
  }
  try {
    parseWhaledProfilePreflight(
      result.stdout,
      nonce,
      currentWhaledPreflightRuntimeIdentity(),
      identity
    )
  } catch (cause) {
    throw new WhaledBundledRuntimeError('The bundled runtime returned invalid readiness identity', {
      cause
    })
  }
}

/** Call once readiness is published: only a launch that got there lets the next one skip. */
export async function confirmBundledWhaledStartupQualified(): Promise<void> {
  const qualified = pendingQualification
  pendingQualification = null
  if (qualified) {
    markerRecording = recordWhaledStartupQualification(qualified.directory, qualified.key)
    await markerRecording
  }
}

export async function runWhaledProfilePreflight(
  nonce: string | undefined,
  options: { nativeFeatures?: boolean; servedUserDataPath?: string } = {}
): Promise<void> {
  const checkedNonce = z.string().uuid().parse(nonce)
  const directory = resolveBundledWhaledSlot()
  // Host Node rollback launchers do not serve the bundled slot.
  const bundled = isRunningAsBundledWhaledRuntime(directory)
  const fullCheck = async () => {
    let artifactVersion: string
    try {
      artifactVersion = await readWhaledArtifactIdentity(directory)
    } catch (cause) {
      throw new WhaledBundledRuntimeError('The bundled Whale artifacts are incomplete or altered', {
        cause
      })
    }
    const result = await preflightProfileStateRuntime()
    if (bundled) {
      await preflightWhaledNativeRuntime(options)
    }
    return { artifactVersion, result }
  }
  // A stager asks the candidate itself to vouch for the slot it just fully checked.
  const installed =
    options.nativeFeatures === true &&
    process.env[WHALED_RECORD_STARTUP_QUALIFICATION_ENV] === '1' &&
    process.platform !== 'win32' &&
    (await isQualifiableWhaledSlot(directory)) &&
    bundled
      ? await readInstalledVersion(directory)
      : null
  const { value, key } =
    installed === null
      ? { value: await fullCheck(), key: null }
      : await whaledStartupQualificationUnchangedBy(directory, installed, fullCheck)
  const { artifactVersion, result } = value
  const startupQualified = key !== null && artifactVersion === installed
  if (startupQualified) {
    await recordWhaledStartupQualification(directory, key)
  }
  const runtimeIdentity = isBunCompiledExecutable()
    ? { runtime: 'bun' as const, runtimeVersion: process.versions.bun ?? process.versions.node }
    : { runtime: 'node' as const, runtimeVersion: process.versions.node }
  const servedDaemonProbe =
    options.servedUserDataPath === undefined
      ? null
      : await readServedDaemonProbe(options.servedUserDataPath)
  const response: WhaledProfilePreflightResponse = {
    type: 'whale_profile_state_ready',
    nonce: checkedNonce,
    ...runtimeIdentity,
    artifactVersion,
    ...result,
    ...(servedDaemonProbe === null ? {} : servedDaemonProbe),
    candidateCommit: WHALED_CANDIDATE_COMMIT_PROOF,
    ...(startupQualified ? { startupQualified } : {})
  }
  console.log(JSON.stringify(response))
}

/** The served data root, never this probe's own, decides which daemons a restart must reach. */
async function readServedDaemonProbe(servedUserDataPath: string): Promise<{
  liveDaemonProtocols: number[] | null
  daemonProtocol?: { protocolVersion: number; previousProtocolVersions: number[] }
}> {
  // A failed probe leaves the crossing unverifiable; it must not fail the candidate itself.
  try {
    // Import lazily: startup preflight loads this module and needs no daemon code.
    const [{ listLiveDaemonProtocols }, { daemonRuntimeDirFor }, protocol] = await Promise.all([
      import('../../daemon/launch/daemon-generation-liveness'),
      import('../../daemon/endpoint/publication/daemon-runtime-dir'),
      import('../../daemon/protocol/daemon-protocol-version')
    ])
    const daemonProtocol = {
      protocolVersion: protocol.PROTOCOL_VERSION,
      previousProtocolVersions: [...protocol.PREVIOUS_DAEMON_PROTOCOL_VERSIONS]
    }
    const liveDaemonProtocols = await listLiveDaemonProtocols(
      daemonRuntimeDirFor(servedUserDataPath),
      [protocol.PROTOCOL_VERSION, ...protocol.PREVIOUS_DAEMON_PROTOCOL_VERSIONS]
    ).catch(() => null)
    return { liveDaemonProtocols, daemonProtocol }
  } catch {
    return { liveDaemonProtocols: null }
  }
}

async function readInstalledVersion(directory: string): Promise<string> {
  try {
    return whaledProfilePreflightResponseSchema.shape.artifactVersion.parse(
      (await readFile(join(directory, WHALED_VERSION_FILENAME), 'utf8')).trim()
    )
  } catch (cause) {
    throw new WhaledBundledRuntimeError(
      'The installed Whale artifact version is missing or invalid',
      {
        cause
      }
    )
  }
}
