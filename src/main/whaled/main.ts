import {
  claimHostMallocTunables,
  dropInheritedWhaleIdentityEnv,
  withHostProcessBootstrap
} from '../ipc/pty/host-env/host-process-bootstrap'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import process from 'node:process'
import {
  WHALED_VERSION,
  WHALED_VERSION_FILENAME
} from '../../shared/remote-runtime/whaled-distribution/whaled-artifacts'
import { installSiblingDir } from '../../shared/runtime/install-sibling-require'
import { main } from './serve-startup/whaled-command-startup'
import { resolveWhaledExitCode } from './serve-startup/whaled-exit-code'
import { reserveServeStdoutForReadiness } from '../server/serve-stdout-boundary'
import {
  evaluateWhaledNativePreflightReport,
  runWhaledNativePreflightVerdict
} from './native-runtime/whaled-native-preflight'
import {
  WHALED_PROFILE_PREFLIGHT_FLAG,
  WHALED_STARTUP_PREFLIGHT_FLAG
} from '../../shared/remote-runtime/whaled-distribution/whaled-profile-preflight'
import { onNodePtyLoadFailure } from '../providers/pty/node-pty-load-failure'
import {
  confirmBundledWhaledStartupQualified,
  discardBundledWhaledStartupQualification,
  forgetBundledWhaledStartupQualification,
  preflightBundledWhaledStartup,
  runWhaledProfilePreflight
} from './runtime-launch/whaled-profile-preflight'
import { assertWhaledServerRuntime } from './runtime-launch/whaled-bundled-runtime'
import {
  formatWhaledNativePreflightReport,
  WHALED_NATIVE_PREFLIGHT_FLAG
} from '../../shared/remote-runtime/whaled-distribution/whaled-native-preflight-report'
import {
  WHALED_CANCEL_MANAGED_STOP_FLAG,
  WHALED_COMPLETE_MANAGED_STOP_FLAG
} from '../../shared/remote-runtime/whaled-lifecycle/whaled-stop-request'
import {
  WHALED_WINDOWS_BREAKAWAY_CONTRACT,
  WINDOWS_BREAKAWAY_LAUNCH_FLAG
} from '../../shared/remote-runtime/whaled-lifecycle/windows-breakaway-launch'
import { runWindowsBreakawayLaunchIfRequested } from './runtime-launch/windows-breakaway-launcher'
import { parseArgs } from './serve-startup/whaled-command-arguments'
import { WHALED_RECLAIM_STALE_LOCK_FLAG } from '../../shared/remote-runtime/whaled-lifecycle/whaled-stale-lock-reclaim'
import { installFatalSignalListenerGuard } from '../crash-reporting/fatal-signal-listener-guard'
import { probeRustPtyHostReadiness } from '../pty/rust-pty-host/rust-pty-binary-path'
import { WHALED_STARTUP_FAILURE_PREFIX } from '../../shared/remote-runtime/whaled-lifecycle/whaled-startup-failure'

function bootstrapWhaledHostProcess(): void {
  // Claim malloc tunables and clear inherited pane/agent identity before any mode can spawn.
  withHostProcessBootstrap('whaled-main', (host) => {
    claimHostMallocTunables(host)
    dropInheritedWhaleIdentityEnv(host)
  })
}

// A fatal V8 trap must crash, never spin on a JS fault-signal listener.
installFatalSignalListenerGuard()
bootstrapWhaledHostProcess()

function failStartup(error: unknown): void {
  console.error(WHALED_STARTUP_FAILURE_PREFIX, error)
  // Distinguish configuration refusals so supervisors cannot restart-spin on them.
  process.exit(resolveWhaledExitCode(error))
}

// A resolved plain-Node module graph proves the build guard; skip probes, ports and data-root locks.
if (process.argv.includes('--whaled-smoke-load-check')) {
  // Activation loads lazily at startup; load it here so the guard still covers its graph.
  void import('../backend/core-runtime-activation').then(() => process.exit(0), failStartup)
} else if (process.argv[2] === '--whaled-structured-provider-load-check') {
  // One-shot launch and stop commands must skip server startup and preflights.
  void import('./native-runtime/whaled-structured-provider-smoke')
    .then(({ smokeLoadWhaledStructuredProviders }) => smokeLoadWhaledStructuredProviders())
    .then(() => process.exit(0))
    .catch(failStartup)
} else if (process.argv[2] === WINDOWS_BREAKAWAY_LAUNCH_FLAG) {
  runWindowsBreakawayLaunchIfRequested(WHALED_WINDOWS_BREAKAWAY_CONTRACT, process.argv)
} else if (
  process.argv[2] === WHALED_COMPLETE_MANAGED_STOP_FLAG ||
  process.argv[2] === WHALED_CANCEL_MANAGED_STOP_FLAG
) {
  void import('./host-lifecycle/managed-stop/whaled-managed-stop-command').then(
    ({ runWhaledManagedStopCommandAndExit }) =>
      runWhaledManagedStopCommandAndExit(process.argv.slice(2))
  )
} else if (process.argv[2] === WHALED_RECLAIM_STALE_LOCK_FLAG) {
  void import('./instance-lock/whaled-stale-lock-reclaim').then(
    ({ runWhaledStaleLockReclaimCommandAndExit }) =>
      runWhaledStaleLockReclaimCommandAndExit(process.argv.slice(2))
  )
} else {
  startWhaledProcess()
}

async function readWhaledCliVersion(): Promise<string> {
  try {
    const raw = (
      await readFile(join(installSiblingDir(dirname(__filename)), WHALED_VERSION_FILENAME), 'utf8')
    ).trim()
    if (raw) {
      return raw
    }
  } catch {
    // Fall back to the compiled version constant when `.version` is absent (dev runs).
  }
  return WHALED_VERSION
}

function startWhaledProcess(): void {
  try {
    const argv = process.argv.slice(2)
    if ((argv.includes('--version') || argv.includes('-v')) && parseArgs(argv).version) {
      void readWhaledCliVersion().then((version) => {
        process.stdout.write(`${version}\n`)
        process.exit(0)
      }, failStartup)
      return
    }
    if ((argv.includes('--help') || argv.includes('-h')) && parseArgs(argv).help) {
      void main(argv).catch(failStartup)
      return
    }
    assertWhaledServerRuntime()
    const flag = process.argv[2]
    if (flag === WHALED_NATIVE_PREFLIGHT_FLAG && process.argv.length === 3) {
      void evaluateWhaledNativePreflightReport()
        .then(({ status, reason }) => {
          const report = formatWhaledNativePreflightReport(status, reason)
          process.stdout.write(`${report}\n`, () => process.exit(0))
        })
        .catch(failStartup)
    } else if (
      (flag === WHALED_STARTUP_PREFLIGHT_FLAG && process.argv.length === 4) ||
      (flag === WHALED_PROFILE_PREFLIGHT_FLAG &&
        (process.argv.length === 4 || process.argv.length === 5))
    ) {
      void runWhaledProfilePreflight(process.argv[3], {
        nativeFeatures: flag === WHALED_PROFILE_PREFLIGHT_FLAG,
        servedUserDataPath: process.argv[4]
      })
        // The owner reads EOF; lingering native handles must not keep this probe alive.
        .then(() => process.stdout.write('', () => process.exit(0)))
        .catch(failStartup)
    } else {
      // Stdout is the readiness API; send incidental diagnostics to stderr.
      reserveServeStdoutForReadiness()
      void preflightBundledWhaledStartup()
        .then(async (qualified) => {
          onNodePtyLoadFailure(() => void discardBundledWhaledStartupQualification())
          // Probe before deferred node-pty loading can crash this process; skip when a slot already
          // qualified on this unchanged host or the Rust whale-terminal-host binary passes its probe.
          const rustPtyHost = qualified ? 'ready' : await probeRustPtyHostReadiness()
          if (
            runWhaledNativePreflightVerdict({ qualified: rustPtyHost === 'ready', rustPtyHost }) !==
            'ok'
          ) {
            forgetBundledWhaledStartupQualification()
          }
          return main()
        })
        .then(confirmBundledWhaledStartupQualified)
        .catch(failStartup)
    }
  } catch (error) {
    failStartup(error)
  }
}
