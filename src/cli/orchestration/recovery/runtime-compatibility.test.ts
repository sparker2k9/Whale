import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  resolveCompatibilityCliCommand,
  resolvePackagedWindowsCompatibilityCommand,
  withInvokedCliCommandInNextStep
} from './runtime-compatibility'

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('resolvePackagedWindowsCompatibilityCommand', () => {
  it('accepts the packaged launcher path a shared tool process publishes', () => {
    vi.stubEnv('WHALE_WINDOWS_PACKAGED_CLI_LAUNCHER', '1')
    vi.stubEnv(
      'WHALE_CLI_COMMAND',
      'C:\\Users\\alice\\AppData\\Local\\Programs\\whale\\resources\\bin\\whale.exe'
    )
    expect(resolvePackagedWindowsCompatibilityCommand()).toBe('whale')
  })

  it('accepts a POSIX whale-ide path', () => {
    vi.stubEnv('WHALE_WINDOWS_PACKAGED_CLI_LAUNCHER', '1')
    vi.stubEnv('WHALE_CLI_COMMAND', '/opt/stably-whale/whale-ide')
    expect(resolvePackagedWindowsCompatibilityCommand()).toBe('whale-ide')
  })

  it('accepts mixed-case Windows executable basenames', () => {
    vi.stubEnv('WHALE_WINDOWS_PACKAGED_CLI_LAUNCHER', '1')
    vi.stubEnv('WHALE_CLI_COMMAND', 'C:\\Program Files\\Whale\\resources\\bin\\Whale.exe')
    expect(resolvePackagedWindowsCompatibilityCommand()).toBe('whale')
  })

  it('still refuses anything that is not the Whale launcher', () => {
    vi.stubEnv('WHALE_WINDOWS_PACKAGED_CLI_LAUNCHER', '1')
    vi.stubEnv('WHALE_CLI_COMMAND', 'C:\\Tools\\whale-dev.exe')
    expect(() => resolvePackagedWindowsCompatibilityCommand()).toThrow(
      'did not provide a valid resume command'
    )
  })
})

describe('resolveCompatibilityCliCommand', () => {
  it('names a dev launcher path as whale-dev', () => {
    vi.stubEnv('WHALE_CLI_COMMAND', '/home/alice/whale/out/whale-dev')
    expect(resolveCompatibilityCliCommand()).toBe('whale-dev')
  })
})

describe('withInvokedCliCommandInNextStep', () => {
  it.runIf(process.platform === 'linux')(
    'rewrites executable commands without corrupting quoted selectors',
    () => {
      vi.stubEnv('WHALE_CLI_COMMAND', 'whale-ide')
      expect(
        withInvokedCliCommandInNextStep(
          "Run `whale computer get-app-state --app <app> --json --environment 'whale dev'` to see what the app shows now."
        )
      ).toBe(
        "Run `whale-ide computer get-app-state --app <app> --json --environment 'whale dev'` to see what the app shows now."
      )
      expect(
        withInvokedCliCommandInNextStep(
          "Run `whale computer get-app-state --app <app> --json --environment 'run whale dev'` to see what the app shows now."
        )
      ).toBe(
        "Run `whale-ide computer get-app-state --app <app> --json --environment 'run whale dev'` to see what the app shows now."
      )
      expect(
        withInvokedCliCommandInNextStep(
          "whale status --environment 'it'\\''$ whale `whale dev`' --json"
        )
      ).toBe("whale-ide status --environment 'it'\\''$ whale `whale dev`' --json")
      expect(
        withInvokedCliCommandInNextStep(
          "Do not re-run 'whale open' to recover, or check 'whale status --json'."
        )
      ).toBe("Do not re-run 'whale-ide open' to recover, or check 'whale-ide status --json'.")
      expect(
        withInvokedCliCommandInNextStep('Element "a`b" not found. Run `whale snapshot`.')
      ).toBe('Element "a`b" not found. Run `whale-ide snapshot`.')
    }
  )
})
