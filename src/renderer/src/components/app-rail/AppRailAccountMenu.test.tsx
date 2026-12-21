import { describe, expect, it } from 'vitest'
import type { WhaleProfileCloudSummary } from '../../../../shared/whale-profiles/whale-profiles'
import { appRailAccount } from './AppRailAccountMenu'

const CLOUD: WhaleProfileCloudSummary = {
  cloudProfileId: 'c1',
  userId: 'u1',
  email: 'alex@example.com',
  displayName: 'Alex Chen',
  linkedAt: 1
}

describe('appRailAccount', () => {
  it('prefers the display name, then the email, then the fallback', () => {
    expect(appRailAccount(CLOUD, 'Whale account')).toEqual({
      name: 'Alex Chen',
      email: 'alex@example.com',
      initial: 'A'
    })
    expect(appRailAccount({ ...CLOUD, displayName: '  ' }, 'Whale account').name).toBe(
      'alex@example.com'
    )
    expect(appRailAccount(undefined, 'Whale account')).toEqual({
      name: 'Whale account',
      email: undefined,
      initial: 'O'
    })
  })
})
