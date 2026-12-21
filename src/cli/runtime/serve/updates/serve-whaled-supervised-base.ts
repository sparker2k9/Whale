import { readFile, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { isValidAppVersion } from '../../../../shared/app-lifecycle/identity/app-version'
import { WHALED_TEMPLATE_MANIFEST_FILENAME } from '../../../../shared/remote-runtime/whaled-distribution/whaled-artifacts'
import {
  WHALED_ACTIVATION_FILENAME,
  WHALED_ACTIVATION_TRANSACTION_DIRNAME
} from '../../../../main/managed-server/whaled-serve-update-runtime'
import { SERVE_RUNTIME_ENV } from '../../../../shared/remote-runtime/serve-supervisor/whaled-local-serve-selection'
import {
  WHALED_REMOTE_DIRNAME,
  parseWhaledServerTarballManifest,
  type WhaledServerTarballManifest
} from '../../../../shared/remote-runtime/serve-supervisor/whaled-supervised-update-handoff'
import { resolveForegroundWhaleExecutable } from '../../whale-app-executable'
import { resolveLocalServeRuntime } from '../startup/serve-whaled-launch'
import { errorMessage } from '../../../../shared/errors/error-message'
import { PACKAGED_APP_ROOT_NAME } from '../supervision/serve-supervisor-relocation'
import type { SupervisedWhaledBootBlocked } from './serve-whaled-slot-selection'

/** The build a supervised server falls back to: a server tarball, or the Linux desktop package that started it. */
export type SupervisedWhaledBase = {
  kind: 'tarball' | 'package'
  appVersion: string
  runtime: WhaledServerTarballManifest['runtime']
  /** The base's own whaled; a package unpacks it first, so this runs only when the base must be named or proven. */
  build: () => Promise<{ whaledVersion: string; dir: string }>
}

export async function readSupervisedWhaledBase(
  appRoot: string,
  userDataPath: string
): Promise<SupervisedWhaledBase | null> {
  try {
    await stat(join(appRoot, 'bin', 'whale-ide'))
    const manifest = parseWhaledServerTarballManifest(
      await readFile(join(appRoot, 'VERSION'), 'utf8')
    )
    if (manifest) {
      const build = { whaledVersion: manifest.whaledVersion, dir: join(appRoot, 'whaled') }
      const { appVersion, runtime } = manifest
      return { kind: 'tarball', appVersion, runtime, build: async () => build }
    }
  } catch {
    // Not a server tarball; it may be the desktop package.
  }
  return basename(appRoot) === PACKAGED_APP_ROOT_NAME
    ? readPackageBase(appRoot, userDataPath)
    : null
}

/** Boot selection's read: a package it cannot read blocks and retries, never boots over the record. */
export function readBootBase(
  appRoot: string,
  userDataPath: string
): Promise<SupervisedWhaledBase | SupervisedWhaledBootBlocked | null> {
  return readSupervisedWhaledBase(appRoot, userDataPath).catch((error: unknown) => ({
    kind: 'blocked',
    code: 'whaled_boot_base_unreadable',
    slot: null,
    retry: true,
    diagnostic: `The installed Whale package could not be read, so nothing was started: ${errorMessage(error)}`
  }))
}

/** Throws while the package cannot be read (an install in progress), so a committed slot is never skipped for it. */
async function readPackageBase(
  appRoot: string,
  userDataPath: string
): Promise<SupervisedWhaledBase | null> {
  const pkg: unknown = JSON.parse(await readFile(join(appRoot, 'out', 'package.json'), 'utf8'))
  const appVersion = pkg && typeof pkg === 'object' && 'version' in pkg ? pkg.version : null
  if (typeof appVersion !== 'string' || !isValidAppVersion(appVersion)) {
    throw new Error(`the installed Whale package names no valid version (${String(appVersion)}).`)
  }
  const manifest = await readFile(
    join(dirname(appRoot), 'whaled-template', WHALED_TEMPLATE_MANIFEST_FILENAME),
    'utf8'
  ).catch(async (error: unknown) => {
    // Local builds may ship no server, so Electron serves them, unless this profile already took an update.
    if (isMissing(error) && !(await hasActivationState(userDataPath))) {
      return null
    }
    throw error
  })
  if (manifest === null) {
    return null
  }
  const template: unknown = JSON.parse(manifest)
  const named = template && typeof template === 'object' && 'runtime' in template
  return {
    kind: 'package',
    appVersion,
    runtime: named && template.runtime === 'standalone-bun' ? 'standalone-bun' : 'node',
    build: async () => {
      // The package's own server, whatever this profile would choose, so recovery never depends on live state.
      const selection = await resolveLocalServeRuntime({
        executable: resolveForegroundWhaleExecutable(),
        appRoot,
        userDataPath,
        usesMacUpdateHandoff: false,
        env: { ...process.env, [SERVE_RUNTIME_ENV]: 'whaled' }
      })
      if (selection.kind !== 'whaled') {
        throw new Error(`the package's server could not be prepared: ${selection.reason}`)
      }
      return {
        whaledVersion: selection.version,
        dir: dirname(selection.entry || selection.runtime)
      }
    }
  }
}

const isMissing = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'

/** Unsure is never absent: only a confirmed-missing marker lets the package fall back to Electron. */
async function hasActivationState(userDataPath: string): Promise<boolean> {
  const remote = join(userDataPath, WHALED_REMOTE_DIRNAME)
  const markers = [WHALED_ACTIVATION_FILENAME, WHALED_ACTIVATION_TRANSACTION_DIRNAME]
  const found = await Promise.all(
    markers.map((name) =>
      stat(join(remote, name)).then(
        () => true,
        (error: unknown) => {
          if (isMissing(error)) {
            return false
          }
          throw error
        }
      )
    )
  )
  return found.some(Boolean)
}
