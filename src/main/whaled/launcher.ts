import { createHash } from 'node:crypto'
import { readFileSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { WHALED_SERVER_ENTRY_FILENAME } from '../../shared/remote-runtime/whaled-distribution/whaled-artifacts'
import {
  assertWhaledServerRuntime,
  handoffToBundledWhaled
} from './runtime-launch/whaled-bundled-runtime'
import { WHALED_EXIT_CONFIGURATION } from './serve-startup/whaled-configuration-exit'
import { enableManagedWhaledCompileCache } from './runtime-launch/whaled-compile-cache'

declare const WHALED_SERVER_SHA256: string

let loadServer: (() => void) | undefined

try {
  if (!handoffToBundledWhaled()) {
    assertWhaledServerRuntime()
    const entry = realpathSync(process.argv[1] ?? __filename)
    const server = join(dirname(entry), WHALED_SERVER_ENTRY_FILENAME)
    if (createHash('sha256').update(readFileSync(server)).digest('hex') !== WHALED_SERVER_SHA256) {
      throw new Error('The Whale server does not match its launcher')
    }
    loadServer = () => {
      enableManagedWhaledCompileCache(dirname(entry))
      createRequire(entry)(server)
    }
  }
} catch (error) {
  console.error('whaled: failed to launch:', error)
  process.exit(WHALED_EXIT_CONFIGURATION)
}

loadServer?.()
