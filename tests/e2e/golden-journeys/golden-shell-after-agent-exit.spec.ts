import { test } from '../desktop/electron-fixtures/whale-app'
import { expect } from '@stablyai/playwright-test'
import {
  configureGoldenStubAgent,
  getGoldenStubAgentLaunchEnv,
  GOLDEN_STUB_EXIT_MARKER,
  launchGoldenStubAgentFromNewTab
} from './golden-stub-agent'
import {
  ensureTerminalVisible,
  waitForActiveWorktree,
  waitForSessionReady
} from '../desktop/renderer-probes/store'
import { waitForRestoredTerminalInputReady } from '../terminal/readiness/restored-terminal-input-readiness'
import { focusActiveTerminalInput, waitForActivePanePtyId } from '../terminal/input/terminal'
import { waitForTerminalOutput } from '../terminal/layout/terminal-pane-operations'
import { createTerminalTabFromMenu } from '../terminal/layout/terminal-tab-menu'
import { dismissSetupScriptPrompts } from '../workspaces/sidebar/sidebar-setup-prompt'

test.use({ launchEnv: getGoldenStubAgentLaunchEnv() })

// Split the marker so terminal input echo cannot impersonate successful shell execution.
function buildSplitMarkerEcho(prefix: string, suffix: string): { command: string; marker: string } {
  const command =
    process.platform === 'win32'
      ? `Write-Output ('${prefix}' + '${suffix}')`
      : `echo "${prefix}""${suffix}"`
  return { command, marker: `${prefix}${suffix}` }
}

test('opens a clean live shell after an agent exits', async ({ whalePage }) => {
  await waitForSessionReady(whalePage)
  await waitForActiveWorktree(whalePage)
  await ensureTerminalVisible(whalePage)
  await configureGoldenStubAgent(whalePage)
  await launchGoldenStubAgentFromNewTab(whalePage)

  // The detected-setup card can appear mid-test and steal keyboard focus on slow CI runners.
  await dismissSetupScriptPrompts(whalePage)
  await focusActiveTerminalInput(whalePage)
  await whalePage.keyboard.type('exit')
  await whalePage.keyboard.press('Enter')
  await waitForTerminalOutput(whalePage, GOLDEN_STUB_EXIT_MARKER, 15_000)

  const tabsBeforeShell = await whalePage.locator('[data-testid="sortable-tab"]').count()
  await createTerminalTabFromMenu(whalePage)
  await expect(whalePage.locator('[data-testid="sortable-tab"]')).toHaveCount(tabsBeforeShell + 1)
  const shellPtyId = await waitForActivePanePtyId(whalePage)
  // A bound pane can precede transport readiness; wait or marker keystrokes may be dropped.
  expect(await waitForRestoredTerminalInputReady(whalePage, shellPtyId)).toBe(true)

  const afterAgent = buildSplitMarkerEcho('after-', 'agent')
  await focusActiveTerminalInput(whalePage)
  await whalePage.keyboard.type(afterAgent.command)
  await whalePage.keyboard.press('Enter')
  await waitForTerminalOutput(whalePage, afterAgent.marker, 15_000)

  const afterShiftEnter = buildSplitMarkerEcho('after-shift-', 'enter')
  await whalePage.keyboard.press('Shift+Enter')
  await whalePage.keyboard.type(afterShiftEnter.command)
  await whalePage.keyboard.press('Enter')
  await waitForTerminalOutput(whalePage, afterShiftEnter.marker, 15_000)
  await expect(whalePage.locator('[data-testid="sortable-tab"]')).toHaveCount(tabsBeforeShell + 1)
})
