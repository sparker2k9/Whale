// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import type { WhaleProfileAuthStatus } from '../../../../../../shared/whale-profiles/whale-profiles'
import { WhaleAccountSettingsPane } from './WhaleAccountSettingsPane'

const SIGNED_IN_AUTH: WhaleProfileAuthStatus = {
  activeProfileId: 'local-default',
  configured: true,
  state: 'connected',
  persistence: 'encrypted',
  cloud: {
    cloudProfileId: 'cloud-1',
    userId: 'user-1',
    email: 'pat@example.com',
    displayName: 'Pat Rivera',
    linkedAt: 1
  }
}

beforeEach(() => {
  vi.stubGlobal('api', {
    whaleProfiles: {
      authStatus: vi.fn().mockResolvedValue(SIGNED_IN_AUTH)
    }
  })
  useAppStore.setState({
    whaleProfileAuthStatus: SIGNED_IN_AUTH,
    whaleProfileAuthStatusError: null
  })
})

afterEach(() => {
  cleanup()
  useAppStore.setState({ whaleProfileAuthStatus: null, whaleProfileAuthStatusError: null })
  vi.unstubAllGlobals()
})

describe('WhaleAccountSettingsPane', () => {
  it('shows the signed-in account details and sign-out button without a Connected pill', async () => {
    render(<WhaleAccountSettingsPane />)

    expect(await screen.findByText('Pat Rivera')).toBeTruthy()
    expect(screen.getByText('pat@example.com')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeTruthy()
    expect(screen.queryByText('Connected')).toBeNull()
  })
})
