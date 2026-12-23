import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const {
  applyWindowsInstallerArchiveFilter,
  getWindowsInstallerArtifactName,
  getWindowsUpdateChannelPublishOptions
} = require('../windows-package-architecture.cjs')

function loadBuilderConfigWithEnv(overrides) {
  const configPath = require.resolve('../electron-builder.config.cjs')
  const saved = new Map()
  for (const key of [
    'WHALE_WIN_HOURLY',
    'WHALE_WIN_ADHOC',
    'WHALE_HOURLY_BUILD_VERSION',
    'WHALE_ADHOC_BUILD_VERSION',
    'WHALE_WINDOWS_ARM64_BUILD'
  ]) {
    saved.set(key, process.env[key])
    delete process.env[key]
  }
  for (const [key, value] of Object.entries(overrides)) {
    process.env[key] = value
  }
  delete require.cache[configPath]
  try {
    return require(configPath)
  } finally {
    delete require.cache[configPath]
    for (const [key, value] of saved.entries()) {
      if (value === undefined) {
        delete process.env[key]
      } else {
        process.env[key] = value
      }
    }
  }
}

describe('Windows package architecture', () => {
  it('gives native ARM64 installers a distinct name', () => {
    expect(getWindowsInstallerArtifactName({ WHALE_WINDOWS_ARM64_BUILD: '1' })).toBe(
      'whale-windows-setup-arm64.${ext}'
    )
    expect(getWindowsInstallerArtifactName({})).toBe('whale-windows-setup.${ext}')
  })

  it('publishes native ARM64 installers on their own update channel', () => {
    expect(getWindowsUpdateChannelPublishOptions({ WHALE_WINDOWS_ARM64_BUILD: '1' })).toEqual({
      channel: 'latest-arm64'
    })
    expect(getWindowsUpdateChannelPublishOptions({})).toEqual({})
  })

  it('keeps arm64 binaries decodable by the NSIS installer extractor on x64 and arm64 builds', () => {
    const arm64Env = { WHALE_WINDOWS_ARM64_BUILD: '1' }
    applyWindowsInstallerArchiveFilter(arm64Env)
    expect(arm64Env.ELECTRON_BUILDER_7Z_FILTER).toBe('BCJ2')

    const x64Env = {}
    applyWindowsInstallerArchiveFilter(x64Env)
    expect(x64Env.ELECTRON_BUILDER_7Z_FILTER).toBe('BCJ2')

    const customEnv = { ELECTRON_BUILDER_7Z_FILTER: 'BCJ' }
    applyWindowsInstallerArchiveFilter(customEnv)
    expect(customEnv.ELECTRON_BUILDER_7Z_FILTER).toBe('BCJ')
  })

  it('builds every channel unsigned and disables updater Authenticode checks', () => {
    for (const env of [
      {},
      { WHALE_WIN_HOURLY: '1', WHALE_HOURLY_BUILD_VERSION: '1.4.306-hourly.202612110100' },
      { WHALE_WIN_ADHOC: '1', WHALE_ADHOC_BUILD_VERSION: '1.4.306-adhoc.20261211010000' }
    ]) {
      const config = loadBuilderConfigWithEnv(env)
      expect(config.win.verifyUpdateCodeSignature).toBe(false)
      expect(config.win.signtoolOptions).toBeUndefined()
    }
  })
})
