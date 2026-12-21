import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { format } from 'node:util'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getRemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import { setupFailure } from '../../ssh/host-server/ssh-host-server-setup-failure'
import { sshHostServerSetupRemedy } from '../../../shared/remote-runtime/ssh/ssh-host-server-setup-remedy'
import {
  heldDataRootOwnerFromWhaledLog,
  WHALED_STARTUP_FAILURE_PREFIX
} from '../../../shared/remote-runtime/whaled-lifecycle/whaled-startup-failure'
import {
  acquireWhaledInstanceLock,
  WHALED_LOCK_FILE_NAME
} from '../../whaled/instance-lock/whaled-instance-lock'
import { WhaledInstanceLockError } from '../../whaled/instance-lock/whaled-data-root-privacy'
import type { WhaledHostTransport } from '../install/whaled-host-transport'
import type * as RuntimeControl from '../install/whaled-remote-runtime-control'
import type * as LogTail from '../install/whaled-remote-log-tail'
import {
  buildPosixOwnerAdmissionProbeScript,
  parseInitialWhaledActivationAdmission
} from './whaled-initial-activation-admission'
import {
  ensureWhaledSlotServing,
  launchWhaledSlot,
  type WhaledSlotOptions
} from './whaled-recovery-slot'

// Host answers in order: slot liveness before the launch, then the data-root owner probe after it failed.
const host = vi.hoisted((): { exec: string[]; log: string } => ({ exec: [], log: '' }))
vi.mock('../install/whaled-remote-runtime-control', async (importOriginal) => ({
  ...(await importOriginal<typeof RuntimeControl>()),
  execWhaledRemote: async () => host.exec.shift() ?? 'UNKNOWN',
  // The launched whaled exits before readiness, as one refused the instance lock does.
  launchWhaledAndAwaitReadiness: async () => ({ state: 'pending' })
}))
vi.mock('../install/whaled-remote-log-tail', async (importOriginal) => {
  const actual = await importOriginal<typeof LogTail>()
  // The real parser applies the same bounds and redaction as a host read.
  const withWhaledLogTail: typeof actual.withWhaledLogTail = async (target, _dir, message) =>
    `${message}\nLast lines of whaled.log:\n${actual.parseWhaledLogTail(target.host, host.log)}`
  return { ...actual, withWhaledLogTail }
})

const options: WhaledSlotOptions = {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the mocked runtime control answers every host command this test reaches.
  conn: {} as WhaledHostTransport,
  host: getRemoteHostPlatform('linux-x64'),
  remoteHome: '/home/u',
  nodePath: 'node',
  userDataDir: '/home/u/.whale',
  bindHost: '127.0.0.1',
  port: 6768
}
const identity = {
  version: '0.1.0+a67f',
  remoteDir: '/home/u/.whale-remote/whaled',
  buildHash: 'h'
}

let dataRoot = ''

/** What whaled's failStartup writes to whaled.log when acquiring the data root's lock is refused. */
function refusedStartupFailure(): string {
  try {
    acquireWhaledInstanceLock(dataRoot)
    throw new Error('expected the acquire to be refused')
  } catch (error) {
    return format(WHALED_STARTUP_FAILURE_PREFIX, error)
  }
}

function heldLockStartupFailure(): string {
  const lock = acquireWhaledInstanceLock(dataRoot)
  try {
    return refusedStartupFailure()
  } finally {
    lock.release()
  }
}

async function failedStart(): Promise<unknown> {
  return await ensureWhaledSlotServing(options, identity).then(
    () => {
      throw new Error('expected the start to fail')
    },
    (error: unknown) => error
  )
}

describe('ensureWhaledSlotServing', () => {
  let heldStartedAt = ''

  beforeEach(() => {
    dataRoot = mkdtempSync(join(tmpdir(), 'whaled-recovery-slot-'))
    host.log = heldLockStartupFailure()
    heldStartedAt = heldDataRootOwnerFromWhaledLog(host.log)?.startedAt ?? ''
    host.exec = ['DEAD', `LIVE ${WHALED_LOCK_FILE_NAME} ${process.pid} ${heldStartedAt}`]
  })
  afterEach(() => rmSync(dataRoot, { recursive: true, force: true }))

  it('tells the user to stop the whaled that holds the data root', async () => {
    const failure = setupFailure(await failedStart())
    expect(failure.detail).toContain(`(pid ${process.pid},`)
    expect(sshHostServerSetupRemedy(failure.code)).toBe('stop-unmanaged-runtime')
  })

  it('does not misattribute a recycled PID whose start timestamp differs from the logged refusal', async () => {
    host.exec = ['DEAD', `LIVE ${WHALED_LOCK_FILE_NAME} ${process.pid} 2099-01-01T00:00:00.000Z`]
    expect(setupFailure(await failedStart()).code).toBeUndefined()
  })

  it('does not misattribute a live PID without start timestamp when the logged refusal recorded one', async () => {
    host.exec = ['DEAD', `LIVE ${WHALED_LOCK_FILE_NAME} ${process.pid}`]
    expect(setupFailure(await failedStart()).code).toBeUndefined()
  })

  it('applies held-data-root attribution to direct launchWhaledSlot rollback callers', async () => {
    host.exec = [`LIVE ${WHALED_LOCK_FILE_NAME} ${process.pid} ${heldStartedAt}`]
    const error = await launchWhaledSlot(options, identity).then(
      () => {
        throw new Error('expected launchWhaledSlot to fail')
      },
      (err: unknown) => err
    )
    expect(sshHostServerSetupRemedy(setupFailure(error).code)).toBe('stop-unmanaged-runtime')
  })

  it('parses optional liveStartedAt from owner admission output', () => {
    expect(
      parseInitialWhaledActivationAdmission(
        `LIVE ${WHALED_LOCK_FILE_NAME} 1234 2026-12-06T10:00:00.000Z`
      )
    ).toMatchObject({
      decision: 'defer',
      code: 'whaled_initial_runtime_live',
      livePid: '1234',
      liveStartedAt: '2026-12-06T10:00:00.000Z'
    })
  })

  it.each(['CLEAR', `LIVE ${WHALED_LOCK_FILE_NAME} 4242`])(
    'keeps a plain retry when the refused owner no longer holds the data root (%s)',
    async (owner) => {
      host.exec = ['DEAD', owner]
      expect(setupFailure(await failedStart()).code).toBeUndefined()
    }
  )

  it('keeps a plain retry when whaled refused a lock that is still being written', async () => {
    writeFileSync(join(dataRoot, WHALED_LOCK_FILE_NAME), '{')
    host.log = refusedStartupFailure()
    expect(host.log).toContain("code: 'whaled_instance_lock_held'")
    expect(setupFailure(await failedStart()).code).toBeUndefined()
  })

  it('keeps a plain retry when a later startup failure follows the refusal', async () => {
    host.log += `\n${format(WHALED_STARTUP_FAILURE_PREFIX, new Error('EADDRINUSE'))}`
    expect(setupFailure(await failedStart()).code).toBeUndefined()
  })

  it('keeps a plain retry when whaled could not judge a holder on another machine', async () => {
    host.log = format(
      WHALED_STARTUP_FAILURE_PREFIX,
      new WhaledInstanceLockError('whaled_instance_lock_holder_unverifiable', 'held on login1')
    )
    expect(setupFailure(await failedStart()).code).toBeUndefined()
  })

  it('defers foreign-machine bootId records as unverifiable instead of treating them as CLEAR', () => {
    const hostMachineId = 'a'.repeat(32)
    const foreignMachineId = 'b'.repeat(32)
    const machineIdPath = join(dataRoot, 'machine-id')
    const bootIdPath = join(dataRoot, 'boot-id')
    const lockPath = join(dataRoot, WHALED_LOCK_FILE_NAME)
    writeFileSync(machineIdPath, `${hostMachineId}\n`)
    writeFileSync(bootIdPath, 'boot-host-2\n')

    const runProbe = (): ReturnType<typeof parseInitialWhaledActivationAdmission> => {
      const script = buildPosixOwnerAdmissionProbeScript({ machineIdPath, bootIdPath })
      const result = spawnSync(
        process.execPath,
        ['-e', script, JSON.stringify([{ name: WHALED_LOCK_FILE_NAME, path: lockPath }])],
        { encoding: 'utf8', timeout: 10_000 }
      )
      expect(result.status).toBe(0)
      return parseInitialWhaledActivationAdmission(result.stdout)
    }

    // Foreign machine with a different bootId must NEVER be treated as CLEAR.
    writeFileSync(
      lockPath,
      JSON.stringify({
        pid: process.pid,
        machineIdentity: foreignMachineId,
        bootId: 'boot-foreign-1',
        acquiredAt: '2026-12-06T10:00:00.000Z'
      })
    )
    expect(runProbe()).toMatchObject({
      decision: 'defer',
      code: 'whaled_initial_runtime_unverifiable'
    })

    // Unknown machineIdentity with a different bootId and live PID must remain LIVE, not CLEAR.
    writeFileSync(
      lockPath,
      JSON.stringify({
        pid: process.pid,
        bootId: 'boot-other-1',
        acquiredAt: '2026-12-06T10:00:00.000Z'
      })
    )
    expect(runProbe()).toMatchObject({
      decision: 'defer',
      code: 'whaled_initial_runtime_live',
      livePid: String(process.pid),
      liveStartedAt: '2026-12-06T10:00:00.000Z'
    })

    // Same machine with a different bootId proves the previous-boot holder exited.
    writeFileSync(
      lockPath,
      JSON.stringify({
        pid: process.pid,
        machineIdentity: hostMachineId,
        bootId: 'boot-host-1',
        acquiredAt: '2026-12-06T10:00:00.000Z'
      })
    )
    expect(runProbe()).toEqual({ decision: 'proceed' })
  })
})
