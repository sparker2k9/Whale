import { readFile, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { WHALED_MANAGED_ACTIVATION_ROOT_ENV } from '../../../shared/remote-runtime/serve-supervisor/whaled-managed-launch-env'
import {
  consumeWhaledStartupQualification,
  isQualifiableWhaledSlot,
  whaledStartupQualificationKey,
  whaledStartupQualificationUnchangedBy,
  recordWhaledStartupQualification
} from './whaled-startup-qualification'
import { createQualifiableWhaledSlot } from './testing/qualifiable-whaled-slot-fixture'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()))
})

/** Same length and same mtime: only the inode change time tells the files apart. */
async function rewriteInPlace(path: string): Promise<void> {
  const before = await stat(path)
  const text = await readFile(path, 'utf8')
  await writeFile(path, text.replace(/^\/\//, '/*').replace(/\n$/, '*'))
  await utimes(path, before.atime, before.mtime)
}

describe('startup qualification of a standalone slot', () => {
  it('admits only a slot directly under the serving profile, or a managed one', async () => {
    const { userDataPath, slotDir } = await createQualifiableWhaledSlot()
    const profile = { WHALE_USER_DATA: userDataPath }

    expect(await isQualifiableWhaledSlot(slotDir, profile, undefined)).toBe(true)
    expect(
      await isQualifiableWhaledSlot(
        slotDir,
        { WHALE_USER_DATA: join(userDataPath, 'other') },
        undefined
      )
    ).toBe(false)
    expect(
      await isQualifiableWhaledSlot(
        join(userDataPath, '.whale-remote', 'runtimes'),
        profile,
        undefined
      )
    ).toBe(false)
    expect(await isQualifiableWhaledSlot('/opt/whale-server/whaled', profile, undefined)).toBe(
      false
    )

    // A data root configured through a link owns the same slots, whichever spelling the slot has.
    const alias = `${userDataPath}-alias`
    await symlink(userDataPath, alias)
    cleanups.push(() => rm(alias, { force: true }))
    const aliased = { WHALE_USER_DATA: alias }
    expect(await isQualifiableWhaledSlot(slotDir, aliased, undefined)).toBe(true)
    expect(
      await isQualifiableWhaledSlot(
        join(alias, '.whale-remote', basename(slotDir)),
        profile,
        undefined
      )
    ).toBe(true)
    expect(await isQualifiableWhaledSlot('/opt/whale-server/whaled', aliased, undefined)).toBe(
      false
    )
    expect(
      await isQualifiableWhaledSlot(
        '/opt/whale-server/whaled',
        { [WHALED_MANAGED_ACTIVATION_ROOT_ENV]: '/x' },
        undefined
      )
    ).toBe(true)
  })

  it('vouches once for a slot the full check left untouched', async () => {
    const { slotDir, version } = await createQualifiableWhaledSlot()

    const { key } = await whaledStartupQualificationUnchangedBy(
      slotDir,
      version,
      async () => 'checked'
    )
    expect(key).not.toBeNull()
    await recordWhaledStartupQualification(slotDir, key!)

    const atLaunch = await whaledStartupQualificationKey(slotDir, version)
    expect(await consumeWhaledStartupQualification(slotDir, atLaunch)).toBe(true)
    expect(await consumeWhaledStartupQualification(slotDir, atLaunch)).toBe(false)
  })

  it('does not vouch when a file changed while the full check ran', async () => {
    const { slotDir, version, artifacts } = await createQualifiableWhaledSlot()

    const { key } = await whaledStartupQualificationUnchangedBy(slotDir, version, () =>
      rewriteInPlace(join(slotDir, artifacts[0]))
    )

    expect(key).toBeNull()
  })

  it.each(['artifact', 'runtime', 'environment'] as const)(
    'requires the full check again after the %s changes',
    async (changed) => {
      const { slotDir, version, artifacts, userDataPath } = await createQualifiableWhaledSlot()
      const runtime = join(userDataPath, 'node')
      await writeFile(runtime, '// runtime 1\n')
      const env = { TMPDIR: '/tmp/one' }
      await recordWhaledStartupQualification(
        slotDir,
        await whaledStartupQualificationKey(slotDir, version, env, runtime)
      )

      if (changed === 'artifact') {
        await rewriteInPlace(join(slotDir, artifacts.at(-1)!))
      } else if (changed === 'runtime') {
        await rewriteInPlace(runtime)
      }
      const atLaunch = await whaledStartupQualificationKey(
        slotDir,
        version,
        changed === 'environment' ? { TMPDIR: '/tmp/two' } : env,
        runtime
      )

      expect(await consumeWhaledStartupQualification(slotDir, atLaunch)).toBe(false)
    }
  )

  it.each([
    ['WHALE_USE_RUST_PTY_HOST', { WHALE_USE_RUST_PTY_HOST: '1' }, { WHALE_USE_RUST_PTY_HOST: '0' }],
    [
      'WHALE_TERMINAL_HOST_BIN',
      { WHALE_TERMINAL_HOST_BIN: '/a/whale-terminal-host' },
      { WHALE_TERMINAL_HOST_BIN: '/b/whale-terminal-host' }
    ]
  ] as const)(
    'invalidates qualification when %s changes',
    async (_name, initialEnv, changedEnv) => {
      const { slotDir, version, userDataPath } = await createQualifiableWhaledSlot()
      const runtime = join(userDataPath, 'node')
      await writeFile(runtime, '// runtime 1\n')
      await recordWhaledStartupQualification(
        slotDir,
        await whaledStartupQualificationKey(slotDir, version, initialEnv, runtime)
      )

      const atLaunch = await whaledStartupQualificationKey(slotDir, version, changedEnv, runtime)
      expect(await consumeWhaledStartupQualification(slotDir, atLaunch)).toBe(false)
    }
  )
})
