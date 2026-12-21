import { defineFixture } from '../../../../component-fixtures/component-fixture'
import type {
  WhaleUninstallEntryState,
  WhaleUninstallHostEntry,
  WhaleUninstallInstallKind,
  WhaleUninstallPath,
  WhaleUninstallPlan
} from '../../../../../../shared/uninstall/whale-uninstall-types'
import { SettingsGroup } from '../../section-layout/SettingsGroup'
import { WhaleUninstallPanel } from './WhaleUninstallSection'
import type { WhaleUninstallModel, WhaleUninstallPhase } from './use-whale-uninstall'

const CODEX_ACCOUNT_HOOKS: WhaleUninstallPath = {
  path: '~/Library/Application Support/whale/codex-accounts/3f2a9c1e-5b7d-4e8a-9c61-2d4f8b0e7a15/home/hooks.json',
  whaledata: { kind: 'codex-account', relative: 'hooks.json' }
}

const AGENTS: [string, string[]][] = [
  ['claude', ['~/.claude/settings.json']],
  ['codex', []],
  ['gemini', ['~/.gemini/settings.json']],
  ['antigravity', ['~/.gemini/config/hooks.json']],
  ['cursor', ['~/.cursor/hooks.json']],
  ['copilot', ['~/.copilot/hooks/whale.json']],
  ['grok', ['~/.grok/hooks/whale-status.json']],
  ['opencode', ['~/.config/opencode/plugins/whale-opencode-status.js']],
  [
    'pi',
    [
      '~/.pi/agent/extensions/whale-status.ts',
      '~/.pi/agent/extensions/whale-titles.ts',
      '~/.pi/agent/extensions/whale-hooks.ts'
    ]
  ],
  ['hermes', ['~/.hermes/plugins/whale-status/']],
  ['kimi', ['~/.kimi-code/config.toml']],
  ['qwen-code', ['~/.qwen/settings.json']]
]

type HostKind = 'connected' | 'offline'

function makeHost(kind: HostKind, state: WhaleUninstallEntryState): WhaleUninstallHostEntry {
  const connected = kind === 'connected'
  return {
    hostId: connected ? 'openclaw' : 'gpu-box',
    label: connected ? 'openclaw' : 'gpu-box',
    connected,
    state,
    detail: connected || state === 'removed' ? null : 'Not connected.'
  }
}

function makePlan(
  state: (part: string) => WhaleUninstallEntryState,
  installKind: WhaleUninstallInstallKind = 'mac-app',
  otherWhaleBuildName: string | null = 'Whale RC',
  hosts: readonly HostKind[] = ['connected']
): WhaleUninstallPlan {
  return {
    installKind,
    agents: AGENTS.map(([agent, paths]) => ({
      agent,
      paths:
        agent === 'codex'
          ? [CODEX_ACCOUNT_HOOKS]
          : paths.map((path) => ({ path, whaledata: null })),
      state: state(`agent:${agent}`),
      detail: state(`agent:${agent}`) === 'error' ? 'Permission denied' : null
    })),
    cliCommand: {
      commandName: 'whale',
      location: '/usr/local/bin/whale',
      state: state('cli'),
      detail: null
    },
    backgroundService: {
      location: 'launchd · com.sparker2k9.whale.serve',
      state: state('service'),
      detail: null
    },
    hookScripts: {
      location: '~/.whale/agent-hooks',
      state: state('scripts'),
      detail: state('scripts') === 'kept-shared' ? 'Still used by codex.' : null
    },
    hosts: hosts.map((kind) => makeHost(kind, state(`host:${kind}`))),
    terminalDaemon: {
      location: '~/Library/Application Support/whale/daemon',
      state: state('daemon'),
      detail: state('daemon') === 'error' ? 'Timed out waiting for daemon self-shutdown' : null
    },
    otherWhaleBuildName,
    appPath: '/Applications/Whale.app',
    removeAppCommand: installKind === 'mac-homebrew' ? 'brew uninstall --cask whale' : null
  }
}

const noop = (): void => {}

function model(
  plan: WhaleUninstallPlan,
  phase: WhaleUninstallPhase,
  runningStep: WhaleUninstallModel['runningStep'] = null
): WhaleUninstallModel {
  return {
    plan,
    loadFailed: false,
    phase,
    runningStep,
    retrying: new Set(),
    start: noop,
    retry: noop,
    reload: noop,
    finish: noop
  }
}

function Frame({ value }: { value: WhaleUninstallModel }): React.JSX.Element {
  return (
    <div className="settings-view-shell bg-background p-8 text-foreground">
      <div>
        <SettingsGroup title="Uninstall">
          <WhaleUninstallPanel model={value} />
        </SettingsGroup>
      </div>
    </div>
  )
}

// Opens the section, then the hooks row, so the agent and host sub-rows are in the shot.
const expand = async (frame: HTMLElement): Promise<void> => {
  frame.querySelector<HTMLButtonElement>('[data-settings-group-disclosure] > button')?.click()
  await new Promise((resolve) => setTimeout(resolve, 50))
  frame.querySelector<HTMLButtonElement>('.divide-y button[aria-expanded="false"]')?.click()
  await new Promise((resolve) => setTimeout(resolve, 50))
}

const present = makePlan(() => 'present')
const removed = makePlan(() => 'removed')

export const collapsed = defineFixture({
  width: 760,
  render: () => <Frame value={model(present, 'idle')} />
})

export const expanded = defineFixture({
  width: 760,
  render: () => <Frame value={model(present, 'idle')} />,
  interact: expand
})

export const expandedHostNotConnected = defineFixture({
  width: 760,
  render: () => (
    <Frame
      value={model(
        makePlan(() => 'present', 'mac-app', 'Whale RC', ['offline']),
        'idle'
      )}
    />
  ),
  interact: expand
})

const done = new Set(['cli', 'service'])
export const running = defineFixture({
  width: 760,
  render: () => (
    <Frame
      value={model(
        makePlan((part) => (part.startsWith('agent:') || done.has(part) ? 'removed' : 'present')),
        'running',
        'hook-scripts'
      )}
    />
  ),
  interact: expand
})

export const doneMacApp = defineFixture({
  width: 760,
  render: () => <Frame value={model(removed, 'done')} />,
  interact: expand
})

export const doneHomebrew = defineFixture({
  width: 760,
  render: () => (
    <Frame
      value={model(
        makePlan(() => 'removed', 'mac-homebrew'),
        'done'
      )}
    />
  ),
  interact: expand
})

export const partialFailure = defineFixture({
  width: 760,
  render: () => (
    <Frame
      value={model(
        makePlan(
          (part) => {
            if (part === 'agent:codex' || part === 'daemon') {
              return 'error'
            }
            if (part === 'host:offline') {
              return 'needs-user'
            }
            // Codex still runs the scripts, so the run kept them.
            if (part === 'scripts') {
              return 'kept-shared'
            }
            return 'removed'
          },
          'mac-app',
          null,
          ['connected', 'offline']
        ),
        'done'
      )}
    />
  ),
  interact: expand
})
