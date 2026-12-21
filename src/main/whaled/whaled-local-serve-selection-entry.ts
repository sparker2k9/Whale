// App-side CLI probe under ELECTRON_RUN_AS_NODE: print one WHALE_SERVE_RUNTIME selection; diagnostics use stderr.
import { join } from 'node:path'
import process from 'node:process'
import {
  formatServeRuntimeSelection,
  WHALED_LOCAL_SERVE_SELECTION_FLAGS as FLAGS
} from '../../shared/remote-runtime/serve-supervisor/whaled-local-serve-selection'
import { selectServeRuntime } from './serve-startup/whaled-local-serve-selection'
import { pruneDesktopWhaledArtifactCache } from './artifact-slots/whaled-artifact-cache-retention'
import { findAppImageNodeRuntime } from '../node-runtime/appimage-bundled-node-runtime'

function flagValue(argv: readonly string[], flag: string): string | null {
  const index = argv.indexOf(flag)
  return index === -1 ? null : (argv[index + 1] ?? null)
}

async function run(argv: readonly string[]): Promise<void> {
  const userDataPath = flagValue(argv, FLAGS.userData)
  const appRoot = flagValue(argv, FLAGS.appRoot)
  if (!userDataPath || !appRoot) {
    throw new Error(`${FLAGS.userData} and ${FLAGS.appRoot} are required`)
  }
  const selection = await selectServeRuntime({
    env: process.env,
    platform: process.platform,
    userDataPath,
    templateDirs: [
      ...(process.resourcesPath ? [join(process.resourcesPath, 'whaled-template')] : []),
      join(appRoot, 'out', 'whaled-template')
    ],
    bundledNodeRuntime: findAppImageNodeRuntime(process.resourcesPath)
  })
  // whaled skips desktop startup, so bound the slot cache here too.
  await pruneDesktopWhaledArtifactCache(
    userDataPath,
    selection.kind === 'whaled' ? [selection.version] : []
  ).catch(() => [])
  process.stdout.write(`${formatServeRuntimeSelection(selection)}\n`, () => process.exit(0))
}

run(process.argv.slice(2)).catch((error: unknown) => {
  // Selection failure falls back to Electron rather than failing whale serve.
  const reason = `whaled selection failed: ${error instanceof Error ? error.message : String(error)}`
  process.stdout.write(`${formatServeRuntimeSelection({ kind: 'electron', reason })}\n`, () =>
    process.exit(0)
  )
})
