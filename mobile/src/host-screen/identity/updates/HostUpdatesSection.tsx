import { useCallback, useEffect, useRef, useState } from 'react'
import { View } from 'react-native'
import { useFocusEffect } from 'expo-router'
import {
  AGENT_CLI_UPDATE_AGENTS,
  AGENT_CLI_UPDATE_MOBILE_RUNTIME_CAPABILITY,
  type AgentCliUpdateAgent
} from '../../../../../src/shared/agent-launch/installation/agent-cli-update'
import {
  agentCliUpdateBusy,
  agentCliUpdateHostRows,
  agentCliUpdateStartable,
  type AgentCliUpdateHostRow
} from '../../../../../src/shared/agent-launch/installation/agent-cli-update-runs'
import { REMOTE_SERVER_UPDATE_MOBILE_CAPABILITY } from '../../../../../src/shared/remote-runtime/host-catalog/remote-server-update'
import { canUpdateWhaleFromPhone } from '../../../host-descriptors/host-whale-update-support'
import { hasReachedAppVersion } from '../../../../../src/shared/app-lifecycle/identity/app-version'
import { useRpcClientContext } from '../../../transport/connection/client-context'
import { useHostProtocolGates } from '../../../components/host-connection/host-protocol-gates-context'
import { LIST_LEADING_INSET, ListRow } from '../../../components/list/ListGroup'
import { WhaleLogo } from '../../../components/icons/WhaleLogo'
import { MobileBotTextButton } from '../../../bots/MobileBotTextButton'
import { hostManualUpdateSteps } from '../../../host-descriptors/host-manual-update-steps'
import { useMobileTranslation } from '../../../i18n/use-mobile-translation'
import { useMobileCopyFeedback } from '../../../platform/clipboard/use-mobile-copy-feedback'
import { SettingsNote, SettingsSection } from '../../../settings/settings-screen-frame'
import { useMobileColors } from '../../../theme/use-mobile-color-scheme'
import type { RpcClient } from '../../../transport/rpc/rpc-client-contract'
import { HostAgentCliUpdateRow } from './HostAgentCliUpdateRow'
import {
  HostAgentCliUpdateFailureSheet,
  type HostAgentCliUpdateFailure
} from './HostAgentCliUpdateFailureSheet'
import { HostWhaleUpdateSheet } from './HostWhaleUpdateSheet'
import { useHostServerUpdates } from './HostServerUpdateRows'
import { offeredWhaleVersion } from './host-whale-update-snapshot'
import {
  discardHostWhaleUpdate,
  downloadHostWhaleUpdate,
  prepareHostWhaleUpdateSheet,
  readHostWhaleUpdate,
  recheckHostWhaleUpdate,
  restartHostWhaleUpdate,
  settleHostWhaleUpdate
} from './host-whale-update'
import { useHostWhaleUpdate } from './use-host-whale-update'
import {
  checkHostAgentCliUpdates,
  forgetDoneHostAgentCliUpdates,
  runHostAgentCliUpdate,
  subscribeHostAgentCliUpdateEvents,
  useHostAgentCliUpdates
} from './host-agent-cli-updates'
import { triggerError, triggerSelection } from '../../../platform/haptics/haptics'

type ListedCli = { row: AgentCliUpdateHostRow; updatedTo: string | undefined }

/**
 * The computer's Whale version and, when the computer lets a phone update them, its agent CLIs that
 * have a newer release. With nothing to update it is the plain "Whale version" row.
 */
export function HostUpdatesSection(props: {
  hostId: string
  hostName: string
  client: RpcClient | null
  online: boolean
  showToast: (message: string) => void
  /** Arrived from a "needs a newer Whale" notice: open the update, or say how to update. */
  openUpdate?: boolean
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const { copyText, copiedText, copyAnnouncement } = useMobileCopyFeedback()
  // The host route already read status; reusing its gates keeps the last version across a drop.
  const { desktopAppVersion, hostCapabilities, hostPlatform, hostUpdateSupport } =
    useHostProtocolGates()
  const cliUpdates = hostCapabilities.includes(AGENT_CLI_UPDATE_MOBILE_RUNTIME_CAPABILITY)
  const { hostId, client, online } = props
  const state = useHostAgentCliUpdates(hostId)
  const [failureAgent, setFailureAgent] = useState<AgentCliUpdateAgent | null>(null)
  const connections = useRpcClientContext()
  const whaleUpdates = hostCapabilities.includes(REMOTE_SERVER_UPDATE_MOBILE_CAPABILITY)
  const whale = useHostWhaleUpdate(hostId)
  const [sheetOpen, setSheetOpen] = useState(false)
  const installed = whale.snapshot?.appVersion ?? desktopAppVersion
  const offered = offeredWhaleVersion(whale.snapshot)
  const servers = useHostServerUpdates({
    hostId,
    client,
    online,
    hostCapabilities,
    computerVersion: installed,
    computerOffer: offered !== installed ? offered : null,
    computerName: props.hostName,
    showToast: props.showToast
  })

  useEffect(() => {
    forgetDoneHostAgentCliUpdates(hostId)
  }, [hostId])
  // A check during an update answers from before it, so its end is read even under a pushed screen.
  useEffect(() => {
    if (!cliUpdates || !online || !client) {
      return
    }
    return subscribeHostAgentCliUpdateEvents(hostId, client)
  }, [cliUpdates, online, client, hostId])
  // Only while Edit computer is in front: a screen pushed over it must not re-check on a reconnect.
  useFocusEffect(
    useCallback(() => {
      if (cliUpdates && online && client) {
        void checkHostAgentCliUpdates(hostId, client)
      }
      // Reads the computer's own updater only: a check there would also start one on its screen.
      if (whaleUpdates && online && client) {
        void readHostWhaleUpdate(client, hostId)
      }
    }, [cliUpdates, whaleUpdates, online, client, hostId])
  )
  const updatedTo = whale.entry?.phase === 'updated' ? whale.entry.currentVersion : null
  const { showToast } = props
  const foundCurrent = whale.entry?.phase === 'current'
  // Found already current (another client updated it): nothing to announce, so nothing to keep once
  // the sheet is closed, whenever that check came back.
  useEffect(() => {
    if (foundCurrent && !sheetOpen) {
      settleHostWhaleUpdate(hostId)
    }
  }, [foundCurrent, sheetOpen, hostId])
  useEffect(() => {
    if (updatedTo && !sheetOpen) {
      showToast(t('host.updates.updatedTo', 'Updated to {{version}}', { version: updatedTo }))
      settleHostWhaleUpdate(hostId)
    }
  }, [updatedTo, sheetOpen, hostId, showToast, t])

  // Runs outlive this screen (up to minutes); a failure buzzes only while Edit computer is shown.
  const shownRef = useRef(true)
  useEffect(() => {
    shownRef.current = true
    return () => {
      shownRef.current = false
    }
  }, [])
  const rows = cliUpdates ? agentCliUpdateHostRows(state) : []
  // An update that landed on this visit keeps its place in the list as "Updated to".
  const listed = cliUpdates
    ? AGENT_CLI_UPDATE_AGENTS.flatMap((agent): ListedCli[] => {
        const row = rows.find((entry) => entry.agent === agent)
        if (row) {
          return [{ row, updatedTo: undefined }]
        }
        const updatedTo = state.done[agent]
        return updatedTo === undefined
          ? []
          : [{ row: { agent, update: null, run: null }, updatedTo }]
      })
    : []
  const anyDone = listed.some((entry) => entry.updatedTo !== undefined)
  const doneNote = t(
    'host.updates.doneNote',
    'Updated rows leave the list next time you open this screen.'
  )
  const startable = rows.filter(agentCliUpdateStartable)
  const running = rows.some(agentCliUpdateBusy)
  const showUpdateAll = startable.length > 1 && !running
  // One tick per tap as the sends start, and one error buzz when any of them fails while this is shown.
  const runUpdates = (agents: readonly AgentCliUpdateAgent[]) => {
    if (!client) {
      return
    }
    triggerSelection()
    void Promise.all(agents.map((agent) => runHostAgentCliUpdate(hostId, client, agent))).then(
      (failed) => {
        if (shownRef.current && failed.some(Boolean)) {
          triggerError()
        }
      }
    )
  }
  const startRun = (agent: AgentCliUpdateAgent) => runUpdates([agent])
  const copy = (command: string) => {
    void copyText(command, () =>
      props.showToast(t('host.updates.commandNotCopied', 'Couldn’t copy the command'))
    )
  }
  const failureRow = rows.find((row) => row.agent === failureAgent)
  const failure: HostAgentCliUpdateFailure | null =
    failureRow?.run?.phase === 'failed'
      ? {
          agent: failureRow.agent,
          output: failureRow.run.output,
          ...(failureRow.run.command ? { command: failureRow.run.command } : {}),
          retryable: failureRow.update?.runnable === true
        }
      : null

  // A sheet under way keeps its row, even once the computer stops offering the version; a failed one
  // only while the computer is still short of that version, so it never hides a newer offer.
  const entryTarget = whale.entry?.targetVersion ?? null
  const entryOutstanding =
    whale.entry !== null &&
    whale.entry.phase !== 'updated' &&
    whale.entry.phase !== 'current' &&
    (whale.entry.phase !== 'failed' ||
      (entryTarget !== null && !hasReachedAppVersion(installed ?? '', entryTarget)))
  const latest = entryOutstanding ? entryTarget : offered
  const support = whale.snapshot?.support ?? hostUpdateSupport
  const automatic = canUpdateWhaleFromPhone(hostCapabilities, support)
  const whaledue = latest !== null && latest !== installed
  // A finished update is settled by the toast that says so, once the sheet is closed.
  const closeSheet = () => setSheetOpen(false)
  const sheet = (
    <HostWhaleUpdateSheet
      visible={sheetOpen}
      hostName={props.hostName}
      update={whale}
      online={online}
      onClose={closeSheet}
      onDownload={() => void downloadHostWhaleUpdate(connections, hostId, props.hostName)}
      onRecheck={() => void recheckHostWhaleUpdate(connections, hostId, props.hostName)}
      onRestart={() => void restartHostWhaleUpdate(connections, hostId)}
    />
  )
  const openSheet = () => {
    // A failure the computer has since moved past would hide the newer offer this row shows.
    if (whale.entry?.phase === 'failed' && !entryOutstanding) {
      discardHostWhaleUpdate(hostId)
    }
    setSheetOpen(true)
    prepareHostWhaleUpdateSheet(connections, hostId, props.hostName)
  }

  const openedFromNotice = useRef(false)
  useEffect(() => {
    if (props.openUpdate && automatic && whaledue && !openedFromNotice.current) {
      openedFromNotice.current = true
      openSheet()
    }
  })

  if (!installed && listed.length === 0 && !servers.anyDue) {
    return null
  }
  const updateSteps =
    hostManualUpdateSteps(support, hostCapabilities, t, hostPlatform) ??
    // Arrived to update with nothing the phone can install: a desktop too old to take it from a
    // phone, or one whose updater hasn't found the version yet, updates from its own window.
    (props.openUpdate && (!automatic || !whaledue)
      ? support && support.installMode !== 'interactive'
        ? t('host.edit.updateStepsServer', 'Update Whale on the server, then restart it.')
        : t('host.edit.updateStepsDesktop', 'On the computer, open Whale and check for updates.')
      : null)
  if (listed.length === 0 && !whaledue && !servers.anyDue) {
    const snapshotStatus = whale.snapshot?.status
    const upToDate =
      snapshotStatus?.state === 'not-available' &&
      !snapshotStatus.delayedUpdate &&
      support?.automatic === true
    return (
      <>
        <SettingsSection
          footer={updateSteps ?? (upToDate ? t('host.updates.upToDate', 'Up to date') : undefined)}
        >
          <ListRow
            key="version"
            title={t('host.edit.whaleVersion', 'Whale version')}
            value={installed ?? undefined}
          />
        </SettingsSection>
        {/* Stays mounted so a finished update closes itself and says so, once the row stops offering it. */}
        {sheet}
        {servers.sheet}
      </>
    )
  }
  return (
    <>
      {copyAnnouncement}
      <SettingsSection
        title={t('host.updates.title', 'Updates')}
        separatorInset={LIST_LEADING_INSET}
        trailing={
          rows.filter((row) => row.update?.runnable).length > 1 ? (
            // Hidden while updates run, but kept in place so the header doesn't jump.
            <View
              style={{ opacity: showUpdateAll ? 1 : 0 }}
              pointerEvents={showUpdateAll ? 'auto' : 'none'}
              accessibilityElementsHidden={!showUpdateAll}
              importantForAccessibility={showUpdateAll ? 'auto' : 'no-hide-descendants'}
            >
              <MobileBotTextButton
                accent
                label={t('host.updates.updateAll', 'Update all')}
                disabled={!online}
                onPress={() => runUpdates(startable.map((row) => row.agent))}
              />
            </View>
          ) : undefined
        }
        footer={
          // How to update Whale stays when a CLI update finishes beside it.
          updateSteps && anyDone ? (
            <>
              <SettingsNote>{updateSteps}</SettingsNote>
              <SettingsNote>{doneNote}</SettingsNote>
            </>
          ) : anyDone ? (
            doneNote
          ) : (
            (updateSteps ?? undefined)
          )
        }
      >
        {installed ? (
          <ListRow
            key="whale"
            title={t('host.updates.whale', 'Whale')}
            leading={<WhaleLogo size={13} />}
            subtitle={
              whaledue
                ? t('host.updates.versions', '{{installed}} → {{latest}}', {
                    installed,
                    latest
                  })
                : installed
            }
            {...(whaledue && automatic
              ? {
                  value: t('host.updates.update', 'Update'),
                  valueColor: colors.accentBlue,
                  onPress: openSheet
                }
              : {})}
          />
        ) : null}
        {servers.rows}
        {listed.map(({ row, updatedTo }) => (
          <HostAgentCliUpdateRow
            key={row.agent}
            row={row}
            updatedTo={updatedTo}
            online={online}
            onUpdate={() => startRun(row.agent)}
            onCopy={copy}
            copiedCommand={copiedText}
            onOpenFailure={() => setFailureAgent(row.agent)}
          />
        ))}
      </SettingsSection>
      {sheet}
      {servers.sheet}
      <HostAgentCliUpdateFailureSheet
        failure={failure}
        hostName={props.hostName}
        online={online}
        onClose={() => setFailureAgent(null)}
        onCopy={copy}
        copiedCommand={copiedText}
        onTryAgain={(agent) => {
          setFailureAgent(null)
          startRun(agent)
        }}
      />
    </>
  )
}
