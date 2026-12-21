import type {
  AccountDeletionPreviewResult,
  AccountDeletionStartResult
} from '../../../../../../shared/whale-profiles/account-deletion'
import type { WhaleProfileAuthStatus } from '../../../../../../shared/whale-profiles/whale-profiles'
import { defineFixture } from '../../../../component-fixtures/component-fixture'
import { SettingsGroup } from '../../section-layout/SettingsGroup'
import { WhaleUninstallPanel } from '../uninstall/WhaleUninstallSection'
import type { WhaleUninstallModel } from '../uninstall/use-whale-uninstall'
import { DeleteAccountDialog } from './DeleteAccountDialog'
import { DeleteAccountSection } from './DeleteAccountSection'

const EMAIL = 'jane@example.com'

const CONNECTED_AUTH_STATUS: WhaleProfileAuthStatus = {
  activeProfileId: 'local-default',
  configured: true,
  state: 'connected',
  persistence: 'encrypted',
  cloud: {
    cloudProfileId: 'prof_1',
    userId: 'usr_1',
    email: EMAIL,
    displayName: 'Jane Cooper',
    linkedAt: 1_700_000_000_000
  },
  capabilities: {
    flags: { 'account.selfDelete': true },
    refreshedAt: 1_700_000_000_000,
    consoleOrigin: 'https://console.onwhale.dev'
  }
}

const READY_PREVIEW: AccountDeletionPreviewResult = {
  status: 'ok',
  preview: {
    email: EMAIL,
    blocked: false,
    blockerReason: null,
    teams: []
  }
}

const noop = (): void => {}

const UNINSTALL_PREVIEW_MODEL: WhaleUninstallModel = {
  plan: {
    installKind: 'mac-app',
    agents: [
      {
        agent: 'claude',
        paths: [{ path: '~/.claude/settings.json', whaledata: null }],
        state: 'present',
        detail: null
      }
    ],
    cliCommand: {
      commandName: 'whale',
      location: '/usr/local/bin/whale',
      state: 'present',
      detail: null
    },
    backgroundService: null,
    hookScripts: null,
    hosts: [],
    terminalDaemon: {
      location: '~/Library/Application Support/whale/daemon',
      state: 'present',
      detail: null
    },
    otherWhaleBuildName: null,
    appPath: '/Applications/Whale.app',
    removeAppCommand: null
  },
  loadFailed: false,
  phase: 'idle',
  runningStep: null,
  retrying: new Set(),
  start: noop,
  retry: noop,
  reload: noop,
  finish: noop
}

function stubAccountDeletionApi(
  preview: () => Promise<AccountDeletionPreviewResult>,
  start?: () => Promise<AccountDeletionStartResult>
): void {
  window.api.whaleProfiles.accountDeletionPreview = preview
  if (start) {
    window.api.whaleProfiles.accountDeletionStart = start
  }
}

async function typeEmailInDialog(value: string): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 60))
  const input = document.querySelector<HTMLInputElement>('#whale-delete-account-form input')
  if (!input) {
    return
  }
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  setter?.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await new Promise((resolve) => setTimeout(resolve, 40))
}

async function submitDeleteInDialog(): Promise<void> {
  await typeEmailInDialog(EMAIL)
  const submit = document.querySelector<HTMLButtonElement>('button[type="submit"]')
  submit?.click()
  await new Promise((resolve) => setTimeout(resolve, 60))
}

export const advancedSection = defineFixture({
  width: 760,
  store: { whaleProfileAuthStatus: CONNECTED_AUTH_STATUS },
  render: () => (
    <div className="settings-view-shell space-y-8 bg-background p-8 text-foreground">
      <SettingsGroup title="Uninstall">
        <WhaleUninstallPanel model={UNINSTALL_PREVIEW_MODEL} />
      </SettingsGroup>
      <SettingsGroup title="Whale account">
        <DeleteAccountSection />
      </SettingsGroup>
    </div>
  )
})

export const checking = defineFixture({
  width: 640,
  store: { whaleProfileAuthStatus: CONNECTED_AUTH_STATUS },
  setup: () => {
    stubAccountDeletionApi(() => new Promise<AccountDeletionPreviewResult>(() => {}))
  },
  render: () => <DeleteAccountDialog open onOpenChange={noop} />
})

export const teamBlockerMember = defineFixture({
  width: 640,
  store: { whaleProfileAuthStatus: CONNECTED_AUTH_STATUS },
  setup: () => {
    stubAccountDeletionApi(async () => ({
      status: 'ok',
      preview: {
        email: EMAIL,
        blocked: true,
        blockerReason: 'team',
        teams: [{ name: 'Acme', role: 'member' }]
      }
    }))
  },
  render: () => <DeleteAccountDialog open onOpenChange={noop} />
})

export const teamBlockerOwner = defineFixture({
  width: 640,
  store: { whaleProfileAuthStatus: CONNECTED_AUTH_STATUS },
  setup: () => {
    stubAccountDeletionApi(async () => ({
      status: 'ok',
      preview: {
        email: EMAIL,
        blocked: true,
        blockerReason: 'team',
        teams: [{ name: 'Acme', role: 'owner' }]
      }
    }))
  },
  render: () => <DeleteAccountDialog open onOpenChange={noop} />
})

export const manualReviewBlocker = defineFixture({
  width: 640,
  store: { whaleProfileAuthStatus: CONNECTED_AUTH_STATUS },
  setup: () => {
    stubAccountDeletionApi(async () => ({
      status: 'ok',
      preview: {
        email: EMAIL,
        blocked: true,
        blockerReason: 'catch_all',
        teams: []
      }
    }))
  },
  render: () => <DeleteAccountDialog open onOpenChange={noop} />
})

export const confirmEmpty = defineFixture({
  width: 640,
  store: { whaleProfileAuthStatus: CONNECTED_AUTH_STATUS },
  setup: () => {
    stubAccountDeletionApi(async () => READY_PREVIEW)
  },
  render: () => <DeleteAccountDialog open onOpenChange={noop} />
})

export const confirmTyped = defineFixture({
  width: 640,
  store: { whaleProfileAuthStatus: CONNECTED_AUTH_STATUS },
  setup: () => {
    stubAccountDeletionApi(async () => READY_PREVIEW)
  },
  render: () => <DeleteAccountDialog open onOpenChange={noop} />,
  interact: () => typeEmailInDialog(EMAIL)
})

export const errorBeforeFreeze = defineFixture({
  width: 640,
  store: { whaleProfileAuthStatus: CONNECTED_AUTH_STATUS },
  setup: () => {
    stubAccountDeletionApi(
      async () => READY_PREVIEW,
      async () => ({ status: 'failed', error: 'upstream_error', errorCode: 'upstream_error' })
    )
  },
  render: () => <DeleteAccountDialog open onOpenChange={noop} />,
  interact: submitDeleteInDialog
})

export const errorAfterFreeze = defineFixture({
  width: 640,
  store: { whaleProfileAuthStatus: CONNECTED_AUTH_STATUS },
  setup: () => {
    stubAccountDeletionApi(
      async () => READY_PREVIEW,
      async () => ({ status: 'started_with_problem' })
    )
  },
  render: () => <DeleteAccountDialog open onOpenChange={noop} />,
  interact: submitDeleteInDialog
})

export const unknownOutcome = defineFixture({
  width: 640,
  store: { whaleProfileAuthStatus: CONNECTED_AUTH_STATUS },
  setup: () => {
    stubAccountDeletionApi(
      async () => READY_PREVIEW,
      async () => ({ status: 'failed', error: 'network_timeout', errorCode: 'unknown_outcome' })
    )
  },
  render: () => <DeleteAccountDialog open onOpenChange={noop} />,
  interact: submitDeleteInDialog
})
