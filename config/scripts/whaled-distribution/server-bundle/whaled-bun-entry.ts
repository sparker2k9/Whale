import process from 'node:process'
import {
  isWhaleInternalChildName,
  WHALE_INTERNAL_CHILD_FLAG
} from '../../../../src/shared/runtime/whaled-internal-child'
import { enableZodJitlessForBunAot } from '../../../../src/shared/schema/lazy-zod-schema'

declare const __WHALE_BUN_AOT__: boolean | undefined
if (typeof __WHALE_BUN_AOT__ === 'boolean' && __WHALE_BUN_AOT__) {
  enableZodJitlessForBunAot()
}

async function bootWhaledBunBinary(): Promise<void> {
  if (process.argv[2] === WHALE_INTERNAL_CHILD_FLAG) {
    const childName = process.argv[3] ?? ''
    const remainingArgs = process.argv.slice(4)
    if (!isWhaleInternalChildName(childName)) {
      process.stderr.write(`Unknown internal Whale child target: ${childName}\n`)
      process.exit(1)
    }
    if (childName === 'cli') {
      process.argv = [process.argv[0] ?? process.execPath, process.execPath, ...remainingArgs]
      const cliCwd =
        typeof process.env.WHALE_CLI_CWD === 'string' && process.env.WHALE_CLI_CWD.length > 0
          ? process.env.WHALE_CLI_CWD
          : process.cwd()
      if (remainingArgs[0] === 'mcp' && remainingArgs[1] === 'stdio-bridge') {
        const { main } = await import('../../../../src/cli/index')
        await main(remainingArgs, cliCwd)
      } else {
        await import('../../../../src/cli/runtime/app-launch/packaged-cli-interpreter')
        const { runCliExecutable } = await import('../../../../src/cli/cli-main')
        await runCliExecutable(remainingArgs, cliCwd)
      }
      return
    }
    // Bun reads BUN_OPTIONS before JS starts; clear our internal --smol marker on non-CLI internal children only.
    if (process.env.BUN_OPTIONS === '--smol') {
      delete process.env.BUN_OPTIONS
    }
    const { dispatchWhaledInternalMainChild } = await import('./whaled-internal-child-dispatch')
    await dispatchWhaledInternalMainChild(childName, remainingArgs)
    return
  }

  await import('../../../../src/main/whaled/main')
}

void bootWhaledBunBinary().catch((error: unknown) => {
  console.error('[whaled-bun] Fatal startup error:', error)
  process.exit(1)
})
