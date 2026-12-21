import { afterEach, describe, expect, it } from 'vitest'
import { installFakeAppEnvironment } from '../../../../config/scripts/test-runtime/environment/vitest-host-ports-setup'
import { hasAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import {
  allowsPlaintextWhaleCloudSession,
  getWhaleCloudAuthConfig,
  getWhalePushGatewayUrl,
  isWhaleCloudDevAuthEnabled
} from './profile-cloud-auth-config'

const DEV_OVERRIDES = {
  WHALE_CLOUD_API_URL: 'http://127.0.0.1:8787',
  WHALE_CLOUD_CLIENT_ID: 'local-client',
  WHALE_CLOUD_DEV_AUTH: '1',
  WHALE_CLOUD_ALLOW_PLAINTEXT_SESSION: '1'
}

describe('Whale cloud auth config read from the installed app environment', () => {
  afterEach(() => installFakeAppEnvironment())

  it('refuses dev auth, plaintext sessions and HTTP endpoints in a packaged host', () => {
    installFakeAppEnvironment({ isPackaged: () => true })

    expect(isWhaleCloudDevAuthEnabled(DEV_OVERRIDES)).toBe(false)
    expect(allowsPlaintextWhaleCloudSession(DEV_OVERRIDES)).toBe(false)
    expect(getWhaleCloudAuthConfig(DEV_OVERRIDES)).toEqual({
      configured: false,
      setupMessage: 'Whale Cloud sign-in is not configured for this build.'
    })
    expect(getWhalePushGatewayUrl({ WHALE_PUSH_GATEWAY_URL: 'http://127.0.0.1:9000' })).toBe(
      'https://push.onwhale.dev'
    )
    expect(getWhaleCloudAuthConfig({})).toMatchObject({
      configured: true,
      config: { apiBaseUrl: 'https://login.onwhale.dev', clientId: 'whale-desktop' }
    })
  })

  it('allows the dev overrides in an unpackaged host', () => {
    installFakeAppEnvironment({ isPackaged: () => false })

    expect(isWhaleCloudDevAuthEnabled(DEV_OVERRIDES)).toBe(true)
    expect(allowsPlaintextWhaleCloudSession(DEV_OVERRIDES)).toBe(true)
    expect(getWhaleCloudAuthConfig(DEV_OVERRIDES)).toMatchObject({
      configured: true,
      config: { apiBaseUrl: 'http://127.0.0.1:8787', clientId: 'local-client' }
    })
    expect(getWhaleCloudAuthConfig({})).toMatchObject({ configured: false })
  })

  it('ignores WHALE_CLOUD_* env overrides in a packaged managed host', () => {
    installFakeAppEnvironment({ isPackaged: () => true })

    expect(
      getWhaleCloudAuthConfig(
        {
          WHALE_CLOUD_API_URL: 'https://spoofed.example.com',
          WHALE_CLOUD_CLIENT_ID: 'spoofed-client'
        },
        true,
        true
      )
    ).toMatchObject({
      configured: true,
      config: {
        apiBaseUrl: 'https://login.onwhale.dev',
        authorizeEndpoint: 'https://login.onwhale.dev/v1/desktop/auth/authorize',
        clientId: 'whale-desktop'
      }
    })
  })

  it('reads as unpackaged when no app environment is installed, as a bare Node import did', () => {
    // Test setup installs a fake environment, and there is no uninstall API.
    Reflect.deleteProperty(globalThis, Symbol.for('whale.host.appEnvironment'))
    expect(hasAppEnvironment()).toBe(false)

    expect(isWhaleCloudDevAuthEnabled(DEV_OVERRIDES)).toBe(true)
    expect(getWhaleCloudAuthConfig({})).toMatchObject({ configured: false })
  })
})
