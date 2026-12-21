#!/usr/bin/env node
// Compile a standalone Bun `whaled` binary backed by Rust `whale-terminal-host` and `whale-sidecar`
// so remote hosts need zero Node.js runtime or N-API (`node-pty` / `@parcel/watcher`) compatibility.
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { build } from 'esbuild'
import {
  buildWhaledCli,
  WHALED_BUNDLE_PLUGINS,
  WHALED_CHILD_ENTRY_POINTS,
  WHALED_COMMONJS_MODULE_OPTIONS,
  WHALED_EXTERNAL_MODULES,
  WHALED_SERVER_BUILD_TARGET,
  whaledChildOutputFilename
} from './whaled-entry-build.mjs'
import {
  WHALED_CLI_ENTRY_FILENAME,
  WHALED_CLI_PACKAGE_FILENAME,
  WHALED_COMPUTER_USE_RUNTIME_ARTIFACTS,
  WHALED_EMOJI_SHORTCODE_DATASET,
  WHALED_SERVER_TARGET_FILENAME,
  WHALED_VERSION_FILENAME,
  WHALED_WINDOWS_CLI_LAUNCHER_FILENAME,
  whaledRipgrepArtifact
} from '../../../../src/shared/remote-runtime/whaled-distribution/whaled-artifacts.ts'
import {
  agentBrowserDependencyBinaryPath,
  whaledAgentBrowserNativeName
} from '../../../../src/shared/remote-runtime/whaled-distribution/whaled-agent-browser-name.ts'
import { computeWhaledFullVersion } from './whaled-artifact-version.mjs'
import { assertSafeWhaledBunOutDir } from './whaled-bun-out-dir-guard.mjs'
import { stageWhaledMobileWebBundle } from './whaled-mobile-web-bundle.mjs'
import { stageWhaledWindowsCliLauncher } from './whaled-windows-cli-launcher.mjs'
import { stageWhaledWindowsProcessTree } from './whaled-windows-process-tree.mjs'
import { stageWhaledWindowsSecurity } from './whaled-windows-security.mjs'
import { stageWhaledWindowsRegistry } from './whaled-windows-registry.mjs'
import { resolveBuildSourceCommit } from '../../build-identity/build-source-commit.mjs'
import { verifyNativeBinaryFormat } from '../../native-build/native-binary-format.mjs'
import { windowsConptyRuntimeDir } from '../prebuilds/whaled-prebuild-slot-contents.mjs'
import { recordWhaledAotOrderProfile, resolveWhaledAotOrderConfig } from './whaled-aot-order.mjs'

const ROOT = join(import.meta.dirname, '../../..', '..')
const argv = process.argv.slice(2)

function argValue(flag) {
  const index = argv.indexOf(flag)
  return index !== -1 && index + 1 < argv.length ? argv[index + 1] : null
}

const SERVER_TARGET_TO_BUN_TARGET = {
  'darwin-arm64': 'bun-darwin-arm64',
  'darwin-x64': 'bun-darwin-x64-baseline',
  'linux-arm64-glibc': 'bun-linux-arm64',
  'linux-x64-glibc': 'bun-linux-x64-baseline',
  'linux-arm64-musl': 'bun-linux-arm64-musl',
  'linux-x64-musl': 'bun-linux-x64-musl-baseline',
  'win32-arm64': 'bun-windows-arm64',
  'win32-x64': 'bun-windows-x64-baseline'
}

const rawTarget = argValue('--target') ?? process.env.WHALED_BUN_TARGET ?? null
const bunTarget = rawTarget ? (SERVER_TARGET_TO_BUN_TARGET[rawTarget] ?? rawTarget) : null
const bunExecutable = process.env.WHALED_BUN_EXECUTABLE || 'bun'
const explicitDisableAot = argv.includes('--no-aot') || process.env.WHALED_BUN_AOT === '0'
const explicitEnableAot =
  !explicitDisableAot && (argv.includes('--aot') || process.env.WHALED_BUN_AOT === '1')
const enableTrim = argv.includes('--trim') || process.env.WHALED_BUN_TRIM === '1'
const keepFunctionSource = argv.includes('--keep-function-source')
const outDir = resolve(
  argValue('--out-dir') ??
    argValue('--out') ??
    process.env.WHALED_BUN_OUT_DIR ??
    join(ROOT, 'out', 'whaled-bun')
)
const shouldSmoke = argv.includes('--smoke')
const isWindowsTarget = bunTarget ? bunTarget.includes('windows') : process.platform === 'win32'
const targetPlatform = bunTarget
  ? bunTarget.includes('windows')
    ? 'win32'
    : bunTarget.includes('darwin')
      ? 'darwin'
      : 'linux'
  : process.platform
const targetArch = bunTarget ? (bunTarget.includes('arm64') ? 'arm64' : 'x64') : process.arch
function detectHostLinuxLibc() {
  if (process.platform !== 'linux') {
    return null
  }
  const report = process.report?.getReport?.()
  const header = report && typeof report === 'object' ? report.header : null
  return header && typeof header.glibcVersionRuntime === 'string' && header.glibcVersionRuntime
    ? 'glibc'
    : 'musl'
}

const hostLibc = detectHostLinuxLibc()
const targetLibc =
  targetPlatform === 'linux'
    ? bunTarget
      ? bunTarget.includes('musl')
        ? 'musl'
        : 'glibc'
      : (hostLibc ?? 'glibc')
    : null
const buildTargetKey = `${targetPlatform}-${targetArch}`
const serverTarget = targetPlatform === 'linux' ? `${buildTargetKey}-${targetLibc}` : buildTargetKey
// Always pass explicit `--target` (including `-baseline` for x64) so host x64 builds never require AVX2.
const effectiveBunTarget = bunTarget ?? SERVER_TARGET_TO_BUN_TARGET[serverTarget] ?? null
const isHostTarget =
  targetPlatform === process.platform &&
  targetArch === process.arch &&
  (targetPlatform !== 'linux' || targetLibc === hostLibc)
function detectBunAotSupport(executable) {
  const probe = spawnSync(executable, ['build', '--help'], { encoding: 'utf8', timeout: 10_000 })
  return probe.status === 0 && `${probe.stdout ?? ''}${probe.stderr ?? ''}`.includes('--aot')
}
const bunSupportsAot =
  !explicitDisableAot && isHostTarget ? detectBunAotSupport(bunExecutable) : false
if (explicitEnableAot && !isHostTarget) {
  throw new Error(
    `[build-whaled-bun] --aot cannot cross-compile to ${serverTarget}; run on a native ${serverTarget} host or pass --no-aot.`
  )
}
if (explicitEnableAot && !bunSupportsAot) {
  throw new Error(
    `[build-whaled-bun] --aot was requested, but ${bunExecutable} does not support \`bun build --aot\`.`
  )
}
// Default AOT ON for native host builds when the active Bun binary supports `--aot`.
const enableAot = !explicitDisableAot && isHostTarget && bunSupportsAot
const allowAotCodeFromDisk =
  !argv.includes('--no-aot-allow-code-from-disk') &&
  (enableAot ||
    argv.includes('--aot-allow-code-from-disk') ||
    process.env.WHALED_BUN_AOT_ALLOW_CODE_FROM_DISK === '1')
const formatOptions = targetLibc ? { libc: targetLibc } : {}
const exeSuffix = isWindowsTarget ? '.exe' : ''
const whaledBinPath = join(outDir, `whaled${exeSuffix}`)

function resolveRustBinary(crateName, binName) {
  const filename = `${binName}${exeSuffix}`
  const explicitDir = process.env.WHALED_RUST_BIN_DIR
  const targetQualified = [
    ...(explicitDir
      ? [join(explicitDir, serverTarget, filename), join(explicitDir, buildTargetKey, filename)]
      : []),
    join(ROOT, 'native', crateName, '.build', serverTarget, filename),
    join(ROOT, 'native', crateName, '.build', buildTargetKey, filename),
    ...(crateName === 'provider-exec'
      ? [
          ...(serverTarget === 'linux-x64-glibc'
            ? [
                join(
                  ROOT,
                  'out',
                  'whaled-prebuilds',
                  'linux-x64-glibc217',
                  'provider-exec',
                  filename
                )
              ]
            : []),
          join(ROOT, 'out', 'whaled-prebuilds', serverTarget, 'provider-exec', filename)
        ]
      : []),
    ...(crateName === 'journal-file-lock'
      ? [
          ...(serverTarget === 'linux-x64-glibc'
            ? [join(ROOT, 'out', 'whaled-prebuilds', 'linux-x64-glibc217', filename)]
            : []),
          join(ROOT, 'out', 'whaled-prebuilds', serverTarget, filename)
        ]
      : [])
  ]
  const hostFallbacks = isHostTarget
    ? [
        ...(explicitDir ? [join(explicitDir, filename)] : []),
        join(ROOT, 'native', crateName, '.build', targetArch, filename),
        join(ROOT, 'native', crateName, '.build', filename),
        join(ROOT, 'native', crateName, 'target', 'release', filename),
        join(ROOT, 'native', crateName, 'target', 'debug', filename)
      ]
    : []
  return [...targetQualified, ...hostFallbacks].find((candidate) => existsSync(candidate)) ?? null
}

const allowUnsafeOutDir =
  argv.includes('--allow-unsafe-out-dir') || process.env.WHALED_BUN_ALLOW_UNSAFE_OUT_DIR === '1'
// Generous: a first run of a fresh ~100MB binary can sit behind an AV/Gatekeeper scan on CI.
const SMOKE_PROBE_TIMEOUT_MS = 60_000
const SMOKE_SHUTDOWN_TIMEOUT_MS = 15_000
const aotOrderConfig = resolveWhaledAotOrderConfig({ argv, root: ROOT, bunExecutable, enableAot })
const WHALED_BUN_ENTRY_POINT =
  'config/scripts/whaled-distribution/server-bundle/whaled-bun-entry.ts'
const bunExternalModules = [...WHALED_EXTERNAL_MODULES, 'cpu-features']
const rootPackageVersion = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version
const baseBunArgs = [
  'build',
  join(ROOT, WHALED_BUN_ENTRY_POINT),
  '--compile',
  '--minify',
  '--no-compile-autoload-dotenv',
  '--no-compile-autoload-bunfig',
  '--define',
  `__WHALE_CLI_VERSION__=${JSON.stringify(rootPackageVersion)}`,
  '--define',
  `__WHALE_BUN_AOT__=${enableAot ? 'true' : 'false'}`,
  ...(enableAot
    ? [
        '--aot',
        ...(allowAotCodeFromDisk ? ['--aot-allow-code-from-disk'] : []),
        ...(enableTrim ? ['--trim'] : []),
        ...(!keepFunctionSource ? ['--no-compile-function-source'] : [])
      ]
    : []),
  // Native --aot compiles directly for the host without fetching remote cross-compile targets.
  ...(!enableAot && effectiveBunTarget ? [`--target=${effectiveBunTarget}`] : []),
  ...bunExternalModules.flatMap((mod) => ['--external', mod])
]
if (aotOrderConfig.recordOrder) {
  recordWhaledAotOrderProfile({
    bunExecutable,
    root: ROOT,
    baseBunArgs,
    orderFilePath: aotOrderConfig.orderFilePath,
    rootPackageVersion
  })
  process.exit(0)
}
assertSafeWhaledBunOutDir(outDir, {
  root: ROOT,
  tmpDir: tmpdir(),
  runnerTemp: process.env.RUNNER_TEMP ?? '',
  allowUnsafe: allowUnsafeOutDir
})
rmSync(outDir, { recursive: true, force: true })
mkdirSync(join(outDir, 'bin'), { recursive: true })
const bunArgs = [
  ...baseBunArgs,
  ...(aotOrderConfig.useAotOrder ? [`--aot-order=${aotOrderConfig.bunOrderArgPath}`] : []),
  '--outfile',
  whaledBinPath
]
const compileResult = spawnSync(bunExecutable, bunArgs, { cwd: ROOT, stdio: 'inherit' })
if (compileResult.status !== 0) {
  throw new Error(`bun build --compile failed with exit code ${compileResult.status ?? 'unknown'}`)
}
if (!isWindowsTarget) {
  chmodSync(whaledBinPath, 0o755)
}
verifyNativeBinaryFormat(whaledBinPath, targetPlatform, targetArch, formatOptions)
const buildHash = createHash('sha256')
  .update(readFileSync(whaledBinPath))
  .digest('hex')
  .slice(0, 16)
writeFileSync(join(outDir, '.build-hash'), `${buildHash}\n`)
writeFileSync(join(outDir, '.aot'), enableAot ? '1\n' : '0\n')

// 2. Stage sibling Rust & native helper binaries into `bin/`.
for (const [crateName, binName, required] of [
  ['whale-terminal-host', 'whale-terminal-host', true],
  ['whale-sidecar', 'whale-sidecar', true],
  ['journal-file-lock', 'journal-file-lock', true],
  ['provider-exec', 'whale-provider-exec', !isWindowsTarget]
]) {
  let source = resolveRustBinary(crateName, binName)
  if (!source && crateName === 'journal-file-lock' && isHostTarget) {
    const buildLock = spawnSync(
      process.execPath,
      [join(ROOT, 'config/scripts/native-build/build-journal-file-lock.mjs')],
      { cwd: ROOT, stdio: 'inherit' }
    )
    if (buildLock.status === 0) {
      source = resolveRustBinary(crateName, binName)
    }
  }
  if (!source) {
    if (required) {
      throw new Error(
        `[build-whaled-bun] Required native binary ${binName}${exeSuffix} not found for ${serverTarget}; build native/${crateName} or set WHALED_RUST_BIN_DIR.`
      )
    }
    continue
  }
  const dest = join(outDir, 'bin', `${binName}${exeSuffix}`)
  copyFileSync(source, dest)
  if (!isWindowsTarget) {
    chmodSync(dest, 0o755)
  }
  verifyNativeBinaryFormat(dest, targetPlatform, targetArch, formatOptions)
}

// 3. Build child worker scripts flat beside `whaled` and the bundled `whale` CLI entry.
await Promise.all([
  ...Object.values(WHALED_CHILD_ENTRY_POINTS).map((entry) =>
    build({
      ...WHALED_COMMONJS_MODULE_OPTIONS,
      entryPoints: [join(ROOT, entry)],
      bundle: true,
      platform: 'node',
      target: WHALED_SERVER_BUILD_TARGET,
      format: 'cjs',
      outfile: join(outDir, whaledChildOutputFilename(entry)),
      external: WHALED_EXTERNAL_MODULES,
      plugins: WHALED_BUNDLE_PLUGINS,
      minify: true,
      sourcemap: false,
      define: {
        ...WHALED_COMMONJS_MODULE_OPTIONS.define,
        'process.env.NODE_ENV': '"production"'
      },
      logLevel: 'error'
    })
  ),
  buildWhaledCli(join(outDir, WHALED_CLI_ENTRY_FILENAME))
])
const { version: cliVersion } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
const cliPackagePath = join(outDir, WHALED_CLI_PACKAGE_FILENAME)
mkdirSync(dirname(cliPackagePath), { recursive: true })
writeFileSync(
  cliPackagePath,
  `${JSON.stringify({ type: 'commonjs', private: true, version: cliVersion, commit: resolveBuildSourceCommit() })}\n`
)
writeFileSync(join(outDir, WHALED_SERVER_TARGET_FILENAME), `${serverTarget}\n`)

// 3b. On Windows targets, stage N-API addons, `bin/whale.exe`, and bundled ConPTY (`bin/conpty/{conpty.dll,OpenConsole.exe}`).
if (isWindowsTarget) {
  stageWhaledWindowsProcessTree(ROOT, outDir, buildTargetKey)
  stageWhaledWindowsSecurity(ROOT, outDir, buildTargetKey)
  stageWhaledWindowsRegistry(ROOT, outDir, buildTargetKey)
  stageWhaledWindowsCliLauncher(ROOT, outDir, buildTargetKey)
  verifyNativeBinaryFormat(
    join(outDir, ...WHALED_WINDOWS_CLI_LAUNCHER_FILENAME.split('/')),
    'win32',
    targetArch
  )
  const conptySourceDir = windowsConptyRuntimeDir(
    join(ROOT, 'node_modules', 'node-pty'),
    targetArch
  )
  const conptyDestDir = join(outDir, 'bin', 'conpty')
  mkdirSync(conptyDestDir, { recursive: true })
  for (const conptyFile of ['conpty.dll', 'OpenConsole.exe']) {
    const dest = join(conptyDestDir, conptyFile)
    copyFileSync(join(conptySourceDir, conptyFile), dest)
    verifyNativeBinaryFormat(
      dest,
      'win32',
      targetArch,
      conptyFile.endsWith('.dll') ? { peType: 'dll' } : {}
    )
  }
}

// 4. Stage static runtime assets (emoji shortcodes, ripgrep + licenses, computer-use runtimes, mobile-web, native-chat visuals).
const emojiDest = join(outDir, WHALED_EMOJI_SHORTCODE_DATASET)
mkdirSync(dirname(emojiDest), { recursive: true })
copyFileSync(join(ROOT, 'src/shared/text/emojibase-en-shortcodes.json'), emojiDest)
const [, ripgrepPlatform, ripgrepName] = whaledRipgrepArtifact(buildTargetKey).split('/')
const ripgrepSrc = join(
  ROOT,
  'node_modules',
  '@vscode',
  'ripgrep-universal',
  'bin',
  ripgrepPlatform,
  ripgrepName
)
if (!existsSync(ripgrepSrc)) {
  throw new Error(
    `[build-whaled-bun] Required ripgrep binary missing for ${serverTarget}: ${ripgrepSrc}`
  )
}
const ripgrepDir = join(outDir, 'ripgrep', ripgrepPlatform)
mkdirSync(ripgrepDir, { recursive: true })
const ripgrepDest = join(ripgrepDir, ripgrepName)
copyFileSync(ripgrepSrc, ripgrepDest)
if (!isWindowsTarget) {
  chmodSync(ripgrepDest, 0o755)
}
verifyNativeBinaryFormat(ripgrepDest, targetPlatform, targetArch, formatOptions)
cpSync(join(ROOT, 'resources', 'licenses', 'ripgrep'), join(outDir, 'ripgrep', 'licenses'), {
  recursive: true
})
cpSync(join(ROOT, 'resources', 'native-chat-visuals'), join(outDir, 'native-chat-visuals'), {
  recursive: true
})
for (const artifact of WHALED_COMPUTER_USE_RUNTIME_ARTIFACTS) {
  mkdirSync(dirname(join(outDir, artifact)), { recursive: true })
  copyFileSync(join(ROOT, 'native', ...artifact.split('/')), join(outDir, ...artifact.split('/')))
}
let stagedAgentBrowserFilename = null
if (process.env.WHALED_OMIT_AGENT_BROWSER === '0') {
  const browserLibc = targetLibc ?? 'glibc'
  const browserName = whaledAgentBrowserNativeName(targetPlatform, targetArch, browserLibc)
  const browserSrc = join(
    ROOT,
    'node_modules',
    ...agentBrowserDependencyBinaryPath(targetPlatform, targetArch, browserLibc)
  )
  if (existsSync(browserSrc)) {
    const browserDest = join(outDir, browserName)
    copyFileSync(browserSrc, browserDest)
    if (!isWindowsTarget) {
      chmodSync(browserDest, 0o755)
    }
    verifyNativeBinaryFormat(browserDest, targetPlatform, targetArch, formatOptions)
    stagedAgentBrowserFilename = browserName
  }
}
if (existsSync(join(ROOT, 'out', 'mobile-web', 'manifest.json'))) {
  stageWhaledMobileWebBundle(outDir)
}

// Compute `.version` after all staged assets are in place (covers CLI, workers, addons, and assets
// even when `out/mobile-web/manifest.json` is absent).
const fullVersion = computeWhaledFullVersion(outDir, {
  target: serverTarget,
  agentBrowserFilename: stagedAgentBrowserFilename,
  standalone: true
})
writeFileSync(join(outDir, WHALED_VERSION_FILENAME), `${fullVersion}\n`)

console.log(
  `[build-whaled-bun] Built Bun standalone whaled in ${outDir} (target=${effectiveBunTarget ?? buildTargetKey}, aot=${enableAot ? 'on' : 'off'}, aotOrder=${aotOrderConfig.useAotOrder ? 'on' : 'off'}, trim=${enableTrim ? 'on' : 'off'}, buildHash=${buildHash})`
)

// 5. Optional end-to-end smoke test (boots the compiled binary from an empty temp cwd).
if (shouldSmoke) {
  if (!isHostTarget) {
    console.log(`[build-whaled-bun] Skipping --smoke for non-host target ${serverTarget}.`)
    process.exit(0)
  }
  const isolatedCwd = mkdtempSync(join(tmpdir(), 'whaled-bun-smoke-'))
  try {
    const expectedBuildHash = buildHash
    const hashFile = readFileSync(join(outDir, '.build-hash'), 'utf8').trim()
    if (hashFile !== expectedBuildHash) {
      throw new Error(`.build-hash mismatch: got ${hashFile}, expected ${expectedBuildHash}`)
    }
    const versionCheck = spawnSync(whaledBinPath, ['--version'], {
      cwd: isolatedCwd,
      encoding: 'utf8',
      timeout: SMOKE_PROBE_TIMEOUT_MS
    })
    if (
      versionCheck.error ||
      versionCheck.status !== 0 ||
      versionCheck.stdout.trim() !== fullVersion
    ) {
      throw new Error(
        `Version check failed (expected ${fullVersion}): status=${versionCheck.status} signal=${versionCheck.signal} error=${versionCheck.error?.message ?? 'none'} stdout=${versionCheck.stdout} stderr=${versionCheck.stderr}`
      )
    }
    const cliVersionCheck = spawnSync(
      whaledBinPath,
      ['--whale-internal-child', 'cli', '--version'],
      {
        cwd: isolatedCwd,
        encoding: 'utf8',
        timeout: SMOKE_PROBE_TIMEOUT_MS
      }
    )
    if (
      cliVersionCheck.error ||
      cliVersionCheck.status !== 0 ||
      cliVersionCheck.stdout.trim() !== rootPackageVersion
    ) {
      throw new Error(
        `Internal CLI version check failed (expected ${rootPackageVersion}): status=${cliVersionCheck.status} signal=${cliVersionCheck.signal} error=${cliVersionCheck.error?.message ?? 'none'} stdout=${cliVersionCheck.stdout} stderr=${cliVersionCheck.stderr}`
      )
    }
    const ownerAdmissionCheck = spawnSync(
      whaledBinPath,
      ['--whale-internal-child', 'owner-admission', '[]'],
      {
        cwd: isolatedCwd,
        encoding: 'utf8',
        timeout: SMOKE_PROBE_TIMEOUT_MS
      }
    )
    if (
      ownerAdmissionCheck.error ||
      ownerAdmissionCheck.status !== 0 ||
      ownerAdmissionCheck.stdout.trim() !== 'CLEAR'
    ) {
      throw new Error(
        `Internal owner-admission check failed: status=${ownerAdmissionCheck.status} stdout=${ownerAdmissionCheck.stdout} stderr=${ownerAdmissionCheck.stderr}`
      )
    }
    const preflight = spawnSync(whaledBinPath, ['--whaled-native-preflight'], {
      cwd: isolatedCwd,
      encoding: 'utf8',
      timeout: SMOKE_PROBE_TIMEOUT_MS
    })
    if (preflight.error || preflight.status !== 0 || !preflight.stdout.includes('"status":"ok"')) {
      throw new Error(
        `Native preflight failed (status=${preflight.status} signal=${preflight.signal} error=${preflight.error?.message ?? 'none'}): ${preflight.stdout} ${preflight.stderr}`
      )
    }
    const loadCheck = spawnSync(whaledBinPath, ['--whaled-smoke-load-check'], {
      cwd: isolatedCwd,
      encoding: 'utf8',
      timeout: SMOKE_PROBE_TIMEOUT_MS
    })
    if (loadCheck.error || loadCheck.status !== 0) {
      throw new Error(
        `Smoke load check failed (status=${loadCheck.status} signal=${loadCheck.signal} error=${loadCheck.error?.message ?? 'none'}): ${loadCheck.stdout} ${loadCheck.stderr}`
      )
    }
    const userDataDir = join(isolatedCwd, 'user-data')
    mkdirSync(userDataDir, { recursive: true })
    await new Promise((resolveSmoke, rejectSmoke) => {
      const child = spawn(whaledBinPath, ['--port', '0', '--json', '--no-pairing'], {
        cwd: isolatedCwd,
        env: { ...process.env, WHALE_USER_DATA: userDataDir },
        stdio: ['ignore', 'pipe', 'pipe']
      })
      let stdout = ''
      let stderr = ''
      let settled = false
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true
          child.kill('SIGKILL')
          rejectSmoke(
            new Error(`whaled serve readiness timed out.\nstdout: ${stdout}\nstderr: ${stderr}`)
          )
        }
      }, 15_000)
      child.stdout.on('data', (chunk) => {
        stdout += chunk.toString('utf8')
        if (!settled && stdout.includes('"whale_server_ready"')) {
          settled = true
          clearTimeout(timer)
          const readyLine = stdout.split('\n').find((line) => line.includes('"whale_server_ready"'))
          const ready = readyLine ? JSON.parse(readyLine) : null
          if (ready?.health?.terminalDaemon?.state !== 'live') {
            child.kill('SIGKILL')
            rejectSmoke(new Error(`Expected live terminalDaemon in readiness JSON: ${readyLine}`))
            return
          }
          if (ready?.health?.buildHash !== expectedBuildHash) {
            child.kill('SIGKILL')
            rejectSmoke(
              new Error(
                `Readiness buildHash mismatch: got ${String(ready?.health?.buildHash)}, expected ${expectedBuildHash}`
              )
            )
            return
          }
          if (stderr.includes('entry not found') || stderr.includes('journal-database-open')) {
            child.kill('SIGKILL')
            rejectSmoke(new Error(`Unexpected startup error during Bun whaled boot:\n${stderr}`))
            return
          }
          child.kill('SIGTERM')
          const shutdownTimer = setTimeout(() => {
            child.kill('SIGKILL')
            rejectSmoke(
              new Error(
                `whaled serve did not exit within ${SMOKE_SHUTDOWN_TIMEOUT_MS}ms after SIGTERM.\nstdout: ${stdout}\nstderr: ${stderr}`
              )
            )
          }, SMOKE_SHUTDOWN_TIMEOUT_MS)
          child.once('exit', () => {
            clearTimeout(shutdownTimer)
            resolveSmoke()
          })
        }
      })
      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString('utf8')
      })
      child.once('exit', (code) => {
        if (!settled) {
          settled = true
          clearTimeout(timer)
          rejectSmoke(
            new Error(
              `whaled serve exited early (code=${code}).\nstdout: ${stdout}\nstderr: ${stderr}`
            )
          )
        }
      })
    })
    console.log(
      '[build-whaled-bun] Smoke test PASSED (preflight + load-check + live `whaled serve`).'
    )
  } finally {
    rmSync(isolatedCwd, { recursive: true, force: true })
  }
}
