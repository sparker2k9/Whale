import type { CommandHandler, HandlerContext } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { rejectRemoteSelectionFlags } from '../dispatch/remote-selection-flag-rejection'
import {
  WHALE_ACCOUNT_APPROVE_IN_BROWSER_RUNTIME_CAPABILITY,
  WHALE_ACCOUNT_SERVER_SIGN_IN_RUNTIME_CAPABILITY
} from '../../shared/whale-account-runtime-capabilities'
import {
  isWhaleAccountApprovalPrompt,
  type WhaleAccountServerStatus,
  type WhaleAccountSignInStatus
} from '../../shared/whale-account-server-sign-in'
import { type AuthInterruptSource, processInterrupts } from './auth-interrupts'
import { assertHostCapability, driveHostSignIn } from './host-sign-in-driver'
import { resolveInvokedCliCommand } from '../orchestration/recovery/runtime-compatibility'

function assertHostSupportsSignIn(
  ctx: HandlerContext,
  capability: string = WHALE_ACCOUNT_SERVER_SIGN_IN_RUNTIME_CAPABILITY
): Promise<void> {
  return assertHostCapability(
    ctx,
    capability,
    'The running Whale on this host is too old to sign in from the terminal. Update Whale on this host and try again.'
  )
}

function rejectRemoteFlags(ctx: HandlerContext, command: string): void {
  rejectRemoteSelectionFlags(
    ctx.flags,
    `\`${command}\`. Run it in a terminal on the host you want to sign in.`
  )
}

function describeStorageWarning(status: WhaleAccountServerStatus): string | null {
  return status.storage.kind === 'host-key' ? `Note: ${status.storage.warning}` : null
}

function formatStatus(status: WhaleAccountServerStatus): string {
  const lines: string[] = []
  if (status.state === 'signed-in') {
    const org = status.orgName ? ` · ${status.orgName}` : ''
    lines.push(`Signed in as ${status.email ?? 'unknown'}${org}`)
    if (status.lastConfirmedAt) {
      lines.push(
        `Last confirmed by Whale Cloud: ${new Date(status.lastConfirmedAt).toLocaleString()}`
      )
    }
  } else if (status.state === 'unconfigured') {
    lines.push('Whale account sign-in is not configured for this build.')
  } else {
    lines.push(
      status.state === 'reconnect-required' ? 'Signed out: sign in again.' : 'Not signed in.'
    )
    if (status.reason) {
      lines.push(status.reason)
    }
  }
  const warning = describeStorageWarning(status)
  if (warning) {
    lines.push(warning)
  } else if (status.storage.kind === 'refused') {
    lines.push(`Whale can't save a sign-in on this host: ${status.storage.reason}`)
  }
  return lines.join('\n')
}

/** Picks an org by id or exact name, case-insensitively. */
function findOrg(status: WhaleAccountServerStatus, wanted: string): string {
  const needle = wanted.trim().toLowerCase()
  const match = status.organizations?.find(
    (org) => org.orgId.toLowerCase() === needle || org.name.toLowerCase() === needle
  )
  if (!match) {
    const names = status.organizations?.map((org) => org.name).join(', ') || 'none'
    throw new RuntimeClientError(
      'invalid_argument',
      `No organization named "${wanted}" on this account. Choose from: ${names}.`
    )
  }
  return match.orgId
}

export async function runAuthLogin(
  ctx: HandlerContext,
  interrupts: AuthInterruptSource = processInterrupts
): Promise<void> {
  rejectRemoteFlags(ctx, 'whale auth login')
  const orgFlag = ctx.flags.get('org')
  if (orgFlag === true) {
    throw new RuntimeClientError('invalid_argument', 'Missing a value for --org.')
  }
  // Hosts from before approve-in-browser would show a paste prompt this command no longer reads.
  await assertHostSupportsSignIn(ctx, WHALE_ACCOUNT_APPROVE_IN_BROWSER_RUNTIME_CAPABILITY)
  const started = await ctx.client.call<WhaleAccountSignInStatus>('whaleAccount.signIn.start', {
    switchAccount: ctx.flags.get('switch') === true,
    approveInBrowser: true
  })
  const done = await driveHostSignIn(ctx, {
    flow: started.result,
    methods: { wait: 'whaleAccount.signIn.wait', cancel: 'whaleAccount.signIn.cancel' },
    interrupts,
    accepts: (waiting) => isWhaleAccountApprovalPrompt(waiting.prompt),
    onWaiting: async (waiting) => {
      const prompt = waiting.prompt
      if (!isWhaleAccountApprovalPrompt(prompt)) {
        return
      }
      const before = (await ctx.client.call<WhaleAccountServerStatus>('whaleAccount.status')).result
      const warning = describeStorageWarning(before)
      process.stderr.write(
        [
          `Sign in Whale on ${prompt.machineLabel}:`,
          '',
          `  ${prompt.verificationUrl}`,
          '',
          `and check that it shows this code:  ${prompt.userCode}`,
          ...(warning ? ['', warning] : []),
          '',
          'Waiting for you to approve… (Ctrl+C to cancel)',
          ''
        ].join('\n')
      )
    },
    interrupted: {
      finished: `Interrupted, but the sign-in had already finished: this host is signed in. Run \`${resolveInvokedCliCommand()} auth logout\` to undo it.`,
      unconfirmed: `Interrupted, and the host didn't confirm the sign-in stopped. Run \`${resolveInvokedCliCommand()} auth status\` to check.`
    }
  })
  if (done.phase === 'waiting' || done.phase === 'starting') {
    throw new RuntimeClientError('sign_in_failed', done.error ?? 'The sign-in did not start.')
  }
  if (done.phase !== 'signedIn' || !done.account) {
    throw new RuntimeClientError(
      'sign_in_failed',
      done.error ?? (done.phase === 'cancelled' ? 'The sign-in was cancelled.' : 'Sign-in failed.')
    )
  }
  let account = done.account
  if (typeof orgFlag === 'string') {
    account = (
      await ctx.client.call<WhaleAccountServerStatus>('whaleAccount.selectOrg', {
        orgId: findOrg(account, orgFlag)
      })
    ).result
  }
  printResult({ ...started, result: account }, ctx.json, (status) => {
    const lines = [formatStatus(status)]
    if (typeof orgFlag !== 'string' && (status.organizations?.length ?? 0) > 1) {
      lines.push(
        `This account belongs to ${status.organizations?.length} organizations. Pick one with \`${resolveInvokedCliCommand()} auth login --switch --org <name>\`.`
      )
    }
    return lines.join('\n')
  })
}

export const AUTH_HANDLERS: Record<string, CommandHandler> = {
  'auth login': (ctx) => runAuthLogin(ctx),
  'auth status': async (ctx) => {
    rejectRemoteFlags(ctx, 'whale auth status')
    await assertHostSupportsSignIn(ctx)
    const status = await ctx.client.call<WhaleAccountServerStatus>('whaleAccount.status')
    printResult(status, ctx.json, formatStatus)
    if (status.result.state !== 'signed-in') {
      process.exitCode = 1
    }
  },
  'auth logout': async (ctx) => {
    rejectRemoteFlags(ctx, 'whale auth logout')
    await assertHostSupportsSignIn(ctx)
    const status = await ctx.client.call<WhaleAccountServerStatus>('whaleAccount.signOut')
    printResult(status, ctx.json, formatStatus)
  }
}
