import { basename } from 'node:path'
import { RuntimeClientError } from '../../runtime/connection/types'

// A packaged launcher and a shared tool process publish WHALE_CLI_COMMAND as their executable's path.
function compatibilityCommand(
  raw: string | undefined
): 'whale' | 'whale-ide' | 'whale-dev' | undefined {
  const name = basename((raw ?? '').trim().replaceAll('\\', '/'))
    .replace(/\.(exe|cmd)$/i, '')
    .toLowerCase()
  return name === 'whale' || name === 'whale-ide' || name === 'whale-dev' ? name : undefined
}

export function resolveCompatibilityCliCommand(): 'whale' | 'whale-ide' | 'whale-dev' {
  return (
    compatibilityCommand(process.env.WHALE_CLI_COMMAND) ??
    (process.platform === 'linux' ? 'whale-ide' : 'whale')
  )
}

export function resolvePackagedWindowsCompatibilityCommand(): 'whale' | 'whale-ide' | undefined {
  if (process.env.WHALE_WINDOWS_PACKAGED_CLI_LAUNCHER !== '1') {
    return undefined
  }
  const command = compatibilityCommand(process.env.WHALE_CLI_COMMAND)
  if (command === 'whale' || command === 'whale-ide') {
    return command
  }
  throw new RuntimeClientError(
    'invalid_argument',
    'The packaged Whale launcher did not provide a valid resume command. No question was created.'
  )
}

export async function flushOrchestrationStdout(): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    process.stdout.write('', (error) => {
      if (error) {
        reject(error)
      } else {
        resolve()
      }
    })
  })
}

export function isDevCliInvocation(): boolean {
  return (
    process.env.WHALE_DEV_CLI_INVOCATION === '1' ||
    (process.env.WHALE_USER_DATA_PATH?.includes('whale-dev') ?? false)
  )
}

// Linux desktop installs the app CLI as `whale-ide` (GNOME's screen reader owns `whale`), while
// Whale terminals advertise their shim via WHALE_CLI_COMMAND, dev launchers are `whale-dev`, and
// SSH/headless Node CLIs stay `whale`.
export function resolveInvokedCliCommand(): string {
  if (process.platform !== 'linux') {
    return 'whale'
  }
  const configured = process.env.WHALE_CLI_COMMAND?.trim()
  if (configured) {
    return basename(configured)
  }
  if (isDevCliInvocation()) {
    return 'whale-dev'
  }
  return process.env.ELECTRON_RUN_AS_NODE === '1' ? 'whale-ide' : 'whale'
}

// Command lines only: leaves `name:whale`, paths, `whale://`, `whale-ide` and quoted `whale` names intact.
const CLI_COMMAND_WORD = /(^|[\s`(])whale(?=\s|$)/gm
// Skip whole quoted flag values (e.g. `--environment 'run whale dev'`) so no alternative rewrites inside them.
const NEXT_STEP_CLI_COMMAND_SEGMENT =
  /((?:^|[\s(`])--?[a-zA-Z0-9][-\w]*[=\s](?:'(?:[^']|'\\'')*'|"(?:[^"\\]|\\.)*"))|(^|[`$']\s*|\b(?:Run|run)\s+)whale(?=\s|$)/gm

export function withInvokedCliCommand(text: string): string {
  const command = resolveInvokedCliCommand()
  return command === 'whale'
    ? text
    : text.replace(CLI_COMMAND_WORD, (_match, prefix: string) => `${prefix}${command}`)
}

export function withInvokedCliCommandInNextStep(text: string): string {
  const command = resolveInvokedCliCommand()
  return command === 'whale'
    ? text
    : text.replace(
        NEXT_STEP_CLI_COMMAND_SEGMENT,
        (match, flagValue: string | undefined, prefix: string | undefined) =>
          flagValue !== undefined ? match : `${prefix ?? ''}${command}`
      )
}

export function withInvokedCliCommandInErrorData(data: unknown): unknown {
  if (!data || typeof data !== 'object' || !('nextSteps' in data)) {
    return data
  }
  const rawSteps = (data as { nextSteps?: unknown }).nextSteps
  if (!Array.isArray(rawSteps)) {
    return data
  }
  return {
    ...data,
    nextSteps: rawSteps.map((step) =>
      typeof step === 'string' ? withInvokedCliCommandInNextStep(step) : step
    )
  }
}
