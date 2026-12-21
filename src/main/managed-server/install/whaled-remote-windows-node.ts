// SSH DefaultShell may be cmd.exe or PowerShell; commands must parse identically in both.
import { currentWhaledFence } from '../activation/whaled-activation-fence-scope'
import { WHALED_WINDOWS_FENCE_ARG } from '../host-state/whaled-windows-host-fence-ops'
import {
  WHALED_NODE_RUNTIME_DIR_PREFIX,
  WHALED_NODE_RUNTIME_WINDOWS_EXECUTABLE,
  WHALED_RUNTIMES_DIRNAME
} from '../../../shared/remote-runtime/whaled-distribution/whaled-artifacts'
import {
  pinnedNodeRuntimeAsset,
  type NodeRuntimeTarget
} from '../../../shared/node-runtime/node-runtime-pin'
import { randomUUID } from 'node:crypto'
import type { WhaledHostTransport } from './whaled-host-transport'
import {
  execCommand,
  isUnconfirmedSshCommandTermination
} from '../../ssh/remote-exec/remote-exec-command'
import { RELAY_REMOTE_DIR } from './remote-install-root'
import {
  joinRemotePath,
  remoteDirname,
  type RemoteHostPlatform
} from '../../ssh/remote-host/ssh-remote-platform'
import { quotePowerShellLiteral as powerShellLiteral } from '../../../shared/shell/launch/powershell-native-argument'
import { WHALED_WINDOWS_COMMAND_LINE_UNSAFE_CODE } from '../../whaled/diagnostics/whaled-host-unavailable'
import {
  WHALED_WINDOWS_HOST_SCRIPT,
  WHALED_WINDOWS_HOST_SCRIPT_FILENAME,
  WHALED_WINDOWS_HOST_SCRIPT_PRESENT,
  type WhaledWindowsHostOp
} from '../host-state/whaled-windows-host-script'

const BARE_EXECUTABLE = /^[A-Za-z]:\\[A-Za-z0-9._+~\\-]*$/u
// Leading digits are quoted: PowerShell would read `1e5` as a number and pass `100000`.
const BARE_ARGUMENT = /^[A-Za-z-][A-Za-z0-9._:+=/\\-]*$/u
// cmd.exe expands %; PowerShell expands $, backticks and typographic quotes inside double quotes.
const UNQUOTABLE = /["%$`\r\n\u201C\u201D\u201E\u2018\u2019\u201A\u201B]/u

export class WhaledWindowsCommandLineError extends Error {
  readonly code = WHALED_WINDOWS_COMMAND_LINE_UNSAFE_CODE
  constructor(value: string) {
    super(
      `Whale cannot pass ${JSON.stringify(value)} to node.exe on this Windows host: it contains ` +
        'a character cmd.exe or PowerShell would expand.'
    )
    this.name = 'WhaledWindowsCommandLineError'
  }
}

function windowsPath(value: string): string {
  return value.replace(/\//gu, '\\')
}

function quotedArgument(value: string): string {
  if (BARE_ARGUMENT.test(value)) {
    return value
  }
  // A trailing backslash would escape the closing quote for CommandLineToArgvW.
  if (value === '' || UNQUOTABLE.test(value) || value.endsWith('\\')) {
    throw new WhaledWindowsCommandLineError(value)
  }
  return `"${value}"`
}

function isStandaloneWindowsWhaledExecutable(program: string): boolean {
  const lower = program.toLowerCase()
  return lower === 'whaled.exe' || lower.endsWith('\\whaled.exe')
}

export function whaledWindowsNodeCommandLine(executable: string, args: readonly string[]): string {
  const program = windowsPath(executable)
  const standalone = isStandaloneWindowsWhaledExecutable(program)
  const argv = args.map(quotedArgument)
  if (!standalone && BARE_EXECUTABLE.test(program)) {
    return [program, ...argv].join(' ')
  }
  // The inner line is single-quoted PowerShell inside one double-quoted argument both shells keep.
  for (const value of [program, ...args]) {
    if (UNQUOTABLE.test(value)) {
      throw new WhaledWindowsCommandLineError(value)
    }
  }
  // Compiled standalone Bun binaries honor BUN_BE_BUN/BUN_OPTIONS; scrub both across cmd.exe & PowerShell.
  const scrubPrefix = standalone
    ? ['Remove-Item', 'Env:BUN_BE_BUN,Env:BUN_OPTIONS', '-ErrorAction', 'SilentlyContinue;']
    : []
  const inner = [...scrubPrefix, '&', ...[program, ...args].map(powerShellLiteral)].join(' ')
  return `powershell.exe -NoProfile -NonInteractive -Command "${inner}"`
}

export function whaledRemoteBaseDir(host: RemoteHostPlatform, remoteHome: string): string {
  return joinRemotePath(host, remoteHome, RELAY_REMOTE_DIR)
}

export function whaledWindowsBaseDir(host: RemoteHostPlatform, slotDir: string): string {
  return remoteDirname(slotDir, host)
}

export function whaledWindowsPinnedNodePath(host: RemoteHostPlatform, baseDir: string): string {
  const target: NodeRuntimeTarget = host.arch === 'arm64' ? 'win32-arm64' : 'win32-x64'
  return joinRemotePath(
    host,
    baseDir,
    WHALED_RUNTIMES_DIRNAME,
    `${WHALED_NODE_RUNTIME_DIR_PREFIX}${pinnedNodeRuntimeAsset(target).executableSha256}`,
    WHALED_NODE_RUNTIME_WINDOWS_EXECUTABLE
  )
}

function whaledWindowsHostScriptPath(host: RemoteHostPlatform, baseDir: string): string {
  return joinRemotePath(host, baseDir, WHALED_WINDOWS_HOST_SCRIPT_FILENAME)
}

export function whaledWindowsHostOpCommand(
  host: RemoteHostPlatform,
  baseDir: string,
  op: WhaledWindowsHostOp,
  args: readonly string[]
): string {
  const fence = currentWhaledFence()
  return whaledWindowsNodeCommandLine(whaledWindowsPinnedNodePath(host, baseDir), [
    whaledWindowsHostScriptPath(host, baseDir),
    ...(fence ? [WHALED_WINDOWS_FENCE_ARG, fence.lockDir, fence.token] : []),
    op,
    ...args
  ])
}

export function whaledWindowsSlotOpCommand(
  host: RemoteHostPlatform,
  slotDir: string,
  op: WhaledWindowsHostOp,
  args: readonly string[]
): string {
  return whaledWindowsHostOpCommand(host, whaledWindowsBaseDir(host, slotDir), op, args)
}

export function whaledWindowsHomeOpCommand(
  host: RemoteHostPlatform,
  remoteHome: string,
  op: WhaledWindowsHostOp,
  args: readonly string[]
): string {
  return whaledWindowsHostOpCommand(host, whaledRemoteBaseDir(host, remoteHome), op, args)
}

const stagedHostScripts = new WeakMap<WhaledHostTransport, Set<string>>()

/** Content-addressed scripts publish atomically so concurrent readers never see truncated code. */
export async function installWhaledWindowsHostScript(
  target: { conn: WhaledHostTransport; host: RemoteHostPlatform; signal?: AbortSignal },
  baseDir: string
): Promise<void> {
  const scriptPath = whaledWindowsHostScriptPath(target.host, baseDir)
  const staged = stagedHostScripts.get(target.conn) ?? new Set<string>()
  stagedHostScripts.set(target.conn, staged)
  if (staged.has(scriptPath)) {
    return
  }
  // Run staged host-script ops rather than inline code.
  const runOp = async (
    script: string,
    op: WhaledWindowsHostOp,
    args: string[]
  ): Promise<boolean> => {
    const command = whaledWindowsNodeCommandLine(
      whaledWindowsPinnedNodePath(target.host, baseDir),
      [script, op, ...args]
    )
    const answer = await execCommand(target.conn, command, {
      wrapCommand: false,
      signal: target.signal
    }).catch((error: unknown) => {
      if (isUnconfirmedSshCommandTermination(error)) {
        throw error
      }
      return ''
    })
    return answer.trim().split(/\r?\n/u).at(-1) === WHALED_WINDOWS_HOST_SCRIPT_PRESENT
  }
  if (!(await runOp(scriptPath, 'script-present', []))) {
    const partial = `${scriptPath}.${randomUUID()}.partial`
    await target.conn.writeFile(partial, WHALED_WINDOWS_HOST_SCRIPT, {
      hostPlatform: target.host,
      signal: target.signal
    })
    if (!(await runOp(partial, 'script-install', [scriptPath]))) {
      throw new Error(`Could not stage the whaled host script at ${scriptPath}.`)
    }
  }
  staged.add(scriptPath)
}

export function readWhaledWindowsEncodedAnswer(output: string, marker: string): string | null {
  const line = output
    .split(/\r?\n/u)
    .map((candidate) => candidate.trim())
    .findLast((candidate) => candidate === marker || candidate.startsWith(`${marker} `))
  if (line === undefined) {
    return null
  }
  const encoded = line.slice(marker.length).trim()
  if (!/^[A-Za-z0-9+/]*={0,2}$/u.test(encoded)) {
    return null
  }
  return Buffer.from(encoded, 'base64').toString('utf8')
}
