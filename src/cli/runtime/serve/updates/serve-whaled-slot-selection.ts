/** Chooses what a supervised standalone server boots. A committed slot never falls through to the base tarball unproven. */
import { join } from 'node:path'
import {
  compareAppVersions,
  isValidAppVersion
} from '../../../../shared/app-lifecycle/identity/app-version'
import type { ServeRuntimeSelection } from '../../../../shared/remote-runtime/serve-supervisor/whaled-local-serve-selection'
import {
  WHALED_STANDALONE_TARBALL_CORE_ARTIFACTS,
  WHALED_TARBALL_CORE_ARTIFACTS
} from '../../../../shared/remote-runtime/serve-supervisor/whaled-supervised-update-handoff'
import type { WhaledActivationRecord } from '../../../../main/managed-server/activation/whaled-activation-record'
import type { WhaledHostTransport } from '../../../../main/managed-server/install/whaled-host-transport'
import {
  computeRemoteInstallDir,
  createLocalWhaledHostTransport,
  getRemoteHostPlatform,
  isRemoteInstallComplete,
  WHALED_INSTALL_MODEL,
  readWhaledActivationRecordStrict,
  readRemoteWhaledBuildHash,
  recoverInterruptedWhaledActivation,
  rollBackUnchangedWhaledActivation
} from '../../../../main/managed-server/whaled-serve-update-runtime'
import type { RemoteHostPlatform } from '../../../../main/ssh/remote-host/ssh-remote-platform'
import { errorMessage } from '../../../../shared/errors/error-message'
import { isFile, resolveWhaledSlotRuntime } from './serve-whaled-pinned-runtime'
import { readBootBase, type SupervisedWhaledBase } from './serve-whaled-supervised-base'
import {
  rememberSupervisorFenceTokens,
  supervisedWhaledRecoveryOptions,
  supervisedWhaledSlotOptions
} from './serve-whaled-recovery-options'

export type ResolvedActiveWhaledSlot = Extract<ServeRuntimeSelection, { kind: 'whaled' }> & {
  slotDir: string
  nodeSha256: string | null
  appVersion: string
}

export type SupervisedWhaledBootBlocked = {
  kind: 'blocked'
  code: string
  /** The slot the record names as active, when one could be read. */
  slot: string | null
  /** Another run or a later attempt may clear it; otherwise an operator must. */
  retry: boolean
  diagnostic: string
}

export type SupervisedWhaledBoot =
  | {
      kind: 'base'
      reason:
        | 'not-node-tarball'
        | 'standalone-bun'
        | 'no-active-slot'
        | 'newer-base'
        | 'rolled-back'
    }
  | { kind: 'active'; slot: ResolvedActiveWhaledSlot }
  | SupervisedWhaledBootBlocked

type BootOptions = {
  appRoot: string
  userDataPath: string
  conn: WhaledHostTransport
  host: RemoteHostPlatform
  log?: (line: string) => void
}

/** Null names what is missing through `onMissing`; a slot is usable only with its executable runtime. */
async function resolveSlot(
  options: BootOptions,
  version: string,
  appVersion: string,
  onMissing: (what: string) => void
): Promise<ResolvedActiveWhaledSlot | null> {
  const slotDir = computeRemoteInstallDir(WHALED_INSTALL_MODEL, options.userDataPath, version)
  const resolved = await resolveWhaledSlotRuntime(options, slotDir)
  if (!resolved) {
    onMissing('its runtime executable')
    return null
  }
  const required = resolved.isStandalone
    ? WHALED_STANDALONE_TARBALL_CORE_ARTIFACTS
    : WHALED_TARBALL_CORE_ARTIFACTS
  const complete = await isRemoteInstallComplete(
    options.conn,
    { ...WHALED_INSTALL_MODEL, requiredArtifacts: () => [...required] },
    slotDir,
    options.host
  )
  if (!complete) {
    onMissing('a required slot file')
    return null
  }
  return {
    kind: 'whaled',
    runtime: resolved.runtime,
    entry: resolved.entry,
    version,
    slotDir,
    nodeSha256: resolved.nodeSha256,
    appVersion
  }
}

function compareActiveToBase(
  base: SupervisedWhaledBase | null,
  record: Pick<WhaledActivationRecord, 'active' | 'activeAppVersion'>
): number | null {
  const activeApp = record.active ? record.activeAppVersion : undefined
  if (!base || !activeApp || !isValidAppVersion(activeApp) || !isValidAppVersion(base.appVersion)) {
    return null
  }
  return compareAppVersions(activeApp, base.appVersion)
}

/** True when a strictly newer manual base tarball outranks the committed active slot. */
export function baseOutranksActiveSlot(
  base: SupervisedWhaledBase | null,
  record: Pick<WhaledActivationRecord, 'active' | 'activeAppVersion'>
): boolean {
  return (compareActiveToBase(base, record) ?? 0) < 0
}

/** Reconciles a journal or fence before anything reads the record; only an undo to the base hashes it. */
async function recoverInterruptedActivation(
  options: BootOptions,
  base: SupervisedWhaledBase
): Promise<SupervisedWhaledBootBlocked | null> {
  const recovery = await recoverInterruptedWhaledActivation({
    ...supervisedWhaledRecoveryOptions(options),
    fallbackIncumbent: async (recordBefore) => {
      if (recordBefore.active && !baseOutranksActiveSlot(base, recordBefore)) {
        return null
      }
      const { whaledVersion, dir } = await base.build()
      return {
        version: whaledVersion,
        remoteDir: dir,
        buildHash: await readRemoteWhaledBuildHash(options, dir)
      }
    }
  })
  if (recovery.outcome === 'none') {
    return null
  }
  if (recovery.outcome === 'recovered') {
    options.log?.(
      `[serve] Reconciled an interrupted server update (${recovery.resolution}, active ${recovery.activeVersion ?? 'base tarball'}).`
    )
    return null
  }
  return {
    kind: 'blocked',
    code: recovery.code,
    slot: null,
    retry: recovery.outcome === 'pending',
    diagnostic: `An interrupted server update is not reconciled (${recovery.code}): ${recovery.reason}`
  }
}

async function rollBackUnusableSlot(
  options: BootOptions,
  base: SupervisedWhaledBase,
  record: WhaledActivationRecord,
  missing: string
): Promise<SupervisedWhaledBoot> {
  const active = record.active ?? ''
  let predecessor: ResolvedActiveWhaledSlot | null = null
  const result = await rollBackUnchangedWhaledActivation(supervisedWhaledSlotOptions(options), {
    activeVersion: active,
    provePredecessor: async (current) => {
      if (current.previous) {
        let lacks = ''
        predecessor = await resolveSlot(
          options,
          current.previous,
          current.previousAppVersion ?? base.appVersion,
          (what) => (lacks = what)
        )
        return predecessor
          ? { runtimeDir: predecessor.slotDir }
          : { refusal: `The previous slot ${current.previous} is missing ${lacks}.` }
      }
      const recorded = current.previousBase
      if (!recorded) {
        return { refusal: 'The record does not identify the base build this update replaced.' }
      }
      let baseBuild
      try {
        baseBuild = await base.build()
      } catch (error) {
        return { refusal: `The base build could not be found: ${errorMessage(error)}` }
      }
      const { whaledVersion, dir: baseDir } = baseBuild
      if (
        recorded.whaledVersion !== whaledVersion ||
        recorded.buildHash !== (await readRemoteWhaledBuildHash(options, baseDir))
      ) {
        return {
          refusal: `The base tarball is no longer the ${recorded.whaledVersion} build this update replaced.`
        }
      }
      // The launcher hash proves identity, not that the build can still run.
      const baseArtifacts =
        base.runtime === 'standalone-bun'
          ? WHALED_STANDALONE_TARBALL_CORE_ARTIFACTS
          : WHALED_TARBALL_CORE_ARTIFACTS
      const present = await Promise.all([
        ...baseArtifacts.map((artifact) => isFile(join(baseDir, artifact))),
        resolveWhaledSlotRuntime(options, baseDir).then((runtime) => runtime !== null)
      ])
      return present.every(Boolean)
        ? { runtimeDir: baseDir }
        : { refusal: 'The base tarball is missing a file or the runtime it needs to run.' }
    }
  })
  if (result.outcome === 'refused') {
    return {
      kind: 'blocked',
      code: result.code,
      slot: active,
      retry: result.retry,
      diagnostic:
        `Active server slot ${active} is missing ${missing} and was not rolled back ` +
        `(${result.code}): ${result.reason} The activation record` +
        `${record.snapshot ? ` and snapshot ${record.snapshot.dirName}` : ''} were left unchanged.`
    }
  }
  options.log?.(
    `[serve] Active server slot ${active} is missing ${missing}; profile state is unchanged, so rolled back to ${result.record.active ?? 'the base tarball'}.`
  )
  return predecessor
    ? { kind: 'active', slot: predecessor }
    : { kind: 'base', reason: 'rolled-back' }
}

export async function selectSupervisedWhaledBoot(
  options: BootOptions
): Promise<SupervisedWhaledBoot> {
  rememberSupervisorFenceTokens(options.userDataPath)
  const base = await readBootBase(options.appRoot, options.userDataPath)
  if (!base || base.kind === 'blocked') {
    return base ?? { kind: 'base', reason: 'not-node-tarball' }
  }
  let record: WhaledActivationRecord
  const target = { conn: options.conn, host: options.host, remoteHome: options.userDataPath }
  try {
    // Checked first: recovery reads the record leniently and may commit over damage.
    await readWhaledActivationRecordStrict(target)
    const interrupted = await recoverInterruptedActivation(options, base)
    if (interrupted) {
      return interrupted
    }
    record = await readWhaledActivationRecordStrict(target)
  } catch (error) {
    return {
      kind: 'blocked',
      code: 'whaled_boot_record_unreadable',
      slot: null,
      retry: false,
      diagnostic: `The server's activation state could not be read, so nothing was started and no slot was chosen: ${errorMessage(error)} The record, slots and snapshots were left unchanged; repair or remove the record to recover.`
    }
  }
  if (!record.active) {
    return { kind: 'base', reason: 'no-active-slot' }
  }
  const order = compareActiveToBase(base, record)
  // Only a provably newer manual tarball outranks a committed slot.
  if (order !== null && order < 0) {
    options.log?.(
      `[serve] Base tarball ${base.appVersion} is newer than active slot ${record.activeAppVersion}; booting the base tarball.`
    )
    return { kind: 'base', reason: 'newer-base' }
  }
  let missing = ''
  const slot = await resolveSlot(
    options,
    record.active,
    record.activeAppVersion ?? base.appVersion,
    (w) => (missing = w)
  )
  if (!slot) {
    return rollBackUnusableSlot(options, base, record, missing)
  }
  if (order !== null && order > 0) {
    options.log?.(
      `[serve] Active slot ${record.activeAppVersion} (${record.active}) outranks older base tarball ${base.appVersion}; booting the active slot.`
    )
  }
  return { kind: 'active', slot }
}

/** Updates are supervised on Linux x64/arm64 only; everything else boots as it always has. */
export function selectThisSupervisedWhaledBoot(
  appRoot: string,
  userDataPath: string,
  log: (line: string) => void = (line) => process.stderr.write(`${line}\n`)
): Promise<SupervisedWhaledBoot> {
  if (process.platform !== 'linux' || (process.arch !== 'x64' && process.arch !== 'arm64')) {
    return Promise.resolve({ kind: 'base', reason: 'not-node-tarball' })
  }
  return selectSupervisedWhaledBoot({
    appRoot,
    userDataPath,
    conn: createLocalWhaledHostTransport(),
    host: getRemoteHostPlatform(`linux-${process.arch}`),
    log
  })
}
