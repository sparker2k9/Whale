import { test } from '../desktop/electron-fixtures/whale-app'
import { expect } from '@stablyai/playwright-test'
import {
  configureGoldenStubAgent,
  getGoldenStubAgentLaunchEnv,
  launchGoldenStubAgentFromNewTab
} from './golden-stub-agent'
import {
  ensureTerminalVisible,
  waitForActiveWorktree,
  waitForSessionReady
} from '../desktop/renderer-probes/store'
import { focusActiveTerminalInput } from '../terminal/input/terminal'
import { getTerminalContent } from '../terminal/layout/terminal-pane-identity'

test.use({ launchEnv: getGoldenStubAgentLaunchEnv() })

test('launches an agent TUI with a live multiline composer', async ({ whalePage }) => {
  await waitForSessionReady(whalePage)
  await waitForActiveWorktree(whalePage)
  await ensureTerminalVisible(whalePage)
  await configureGoldenStubAgent(whalePage)
  await launchGoldenStubAgentFromNewTab(whalePage)

  const activeTab = whalePage.locator('[data-testid="sortable-tab"][data-active="true"]')
  await expect(activeTab).toHaveAttribute('data-tab-title', /Codex|Golden Stub Agent/i)

  await focusActiveTerminalInput(whalePage)
  await whalePage.keyboard.type('hello from e2e')
  await whalePage.keyboard.press('Shift+Enter')
  await whalePage.keyboard.type('second line')

  await expect
    .poll(() => getTerminalContent(whalePage), { timeout: 10_000 })
    .toContain('> hello from e2e\r\n  second line')
  expect(await getTerminalContent(whalePage)).not.toContain('GOLDEN_STUB_AGENT_SUBMITTED')
})
