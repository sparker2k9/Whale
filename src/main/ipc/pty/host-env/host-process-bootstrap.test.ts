import { expect, it } from 'vitest'
import {
  claimHostMallocTunables,
  dropInheritedWhaleIdentityEnv,
  withHostProcessBootstrap
} from './host-process-bootstrap'
import { stripInheritedWhaleIdentityEnv } from './inherited-whale-identity-env'

it('rejects copied and expired tokens before changing the host environment', () => {
  const env = { WHALE_PANE_KEY: 'pane', WHALE_HOST_MALLOC_TUNABLES: 'host', GLIBC_TUNABLES: 'host' }
  const original = { ...env }
  const expired = withHostProcessBootstrap(
    'daemon-entry',
    (host) => {
      expect(() => dropInheritedWhaleIdentityEnv({ ...host })).toThrow()
      expect(() => claimHostMallocTunables({ ...host })).toThrow()
      return host
    },
    env
  )
  expect(() => dropInheritedWhaleIdentityEnv(expired)).toThrow()
  expect(() => claimHostMallocTunables(expired)).toThrow()
  expect(env).toEqual(original)
})

it('sanitizes a fresh Windows child map and keeps standalone user shim overrides', () => {
  const env = Object.freeze({
    Whale_Pane_Key: 'pane',
    whale_agent_teams_team_id: 'team',
    Whale_Agent_Teams_Shim_Bin: 'shim',
    PaTh: 'bin'
  })
  expect(stripInheritedWhaleIdentityEnv(env, 'win32')).toEqual({ PaTh: 'bin' })
  const override = { Whale_Agent_Teams_Shim_Bin: 'mine' }
  const child = stripInheritedWhaleIdentityEnv(override, 'win32')
  expect(child).toEqual(override)
  expect(child).not.toBe(override)
  expect(stripInheritedWhaleIdentityEnv(env, 'linux')).toEqual(env)
})
