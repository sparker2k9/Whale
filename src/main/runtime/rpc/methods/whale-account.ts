import { defineMethod, defineStreamingMethod, type RpcContext } from '../core'
import { rpcCallerOperationKey } from '../callers/rpc-caller-identity'
import type { WhaleServerSignIn } from '../../../whale-profiles/whale-server-sign-in'
import { resolveWhaleServerSignIn } from '../../../whale-profiles/whale-server-sign-in-slot'
import {
  WhaleAccountSelectOrgParams,
  WhaleAccountSignInCompleteParams,
  WhaleAccountSignInFlowParams,
  WhaleAccountSignInStartParams,
  WhaleAccountSignInWaitParams,
  WhaleAccountUnsubscribeParams
} from '../../../../shared/rpc-contract/whale-account-params'

// Per-process counter: same-millisecond subscriptions must not evict each other's cleanup.
let subscriptionSeq = 0

async function server(): Promise<WhaleServerSignIn> {
  const installed = await resolveWhaleServerSignIn()
  if (!installed) {
    throw new Error('Signing in to Whale is not available on this host. Update Whale on it.')
  }
  return installed
}

function flowOwner({ caller }: Pick<RpcContext, 'caller'>): string {
  if (!caller) {
    throw new Error('This client cannot sign this host in.')
  }
  return rpcCallerOperationKey(caller)
}

// `workspace`: anyone who can run commands here could run the sign-in in a terminal anyway.
export const WHALE_ACCOUNT_METHODS = [
  defineMethod({
    name: 'whaleAccount.status',
    permission: 'workspace',
    share: 'not-shared',
    params: null,
    handler: async () => (await server()).status()
  }),
  defineMethod({
    name: 'whaleAccount.signIn.start',
    permission: 'workspace',
    share: 'not-shared',
    params: WhaleAccountSignInStartParams,
    handler: async ({ switchAccount, approveInBrowser }, ctx) =>
      (await server()).startSignIn(flowOwner(ctx), switchAccount ? 'switch-account' : 'sign-in', {
        approveInBrowser
      })
  }),
  defineMethod({
    name: 'whaleAccount.signIn.wait',
    permission: 'workspace',
    share: 'not-shared',
    params: WhaleAccountSignInWaitParams,
    handler: async ({ flowId, afterRevision }, ctx) =>
      (await server()).waitSignIn(flowOwner(ctx), flowId, afterRevision, ctx.signal)
  }),
  defineMethod({
    name: 'whaleAccount.signIn.complete',
    permission: 'workspace',
    share: 'not-shared',
    params: WhaleAccountSignInCompleteParams,
    handler: async ({ flowId, code, state, redirectUri }, ctx) =>
      (await server()).completeSignIn(flowOwner(ctx), flowId, { code, state, redirectUri })
  }),
  defineMethod({
    name: 'whaleAccount.signIn.cancel',
    permission: 'workspace',
    share: 'not-shared',
    params: WhaleAccountSignInFlowParams,
    handler: async ({ flowId }, ctx) => (await server()).cancelSignIn(flowOwner(ctx), flowId)
  }),
  defineMethod({
    name: 'whaleAccount.selectOrg',
    permission: 'workspace',
    share: 'not-shared',
    params: WhaleAccountSelectOrgParams,
    handler: async ({ orgId }) => (await server()).selectOrg(orgId)
  }),
  defineMethod({
    name: 'whaleAccount.signOut',
    permission: 'workspace',
    share: 'not-shared',
    params: null,
    handler: async () => (await server()).signOut()
  }),
  defineStreamingMethod({
    name: 'whaleAccount.subscribe',
    permission: 'workspace',
    share: 'not-shared',
    params: null,
    handler: async (_params, { runtime, connectionId }, emit) => {
      const account = await server()
      await new Promise<void>((resolve) => {
        const unsubscribe = account.onChanged((status) => emit({ type: 'status', status }))
        const subscriptionId = `whale-account-${connectionId ?? 'inproc'}-${++subscriptionSeq}`
        runtime.registerSubscriptionCleanup(
          subscriptionId,
          () => {
            unsubscribe()
            emit({ type: 'end' })
            resolve()
          },
          connectionId
        )
        emit({ type: 'ready', subscriptionId, status: account.status() })
      })
    }
  }),
  defineMethod({
    name: 'whaleAccount.unsubscribe',
    permission: 'workspace',
    share: 'not-shared',
    params: WhaleAccountUnsubscribeParams,
    handler: async ({ subscriptionId }, { runtime }) => {
      runtime.cleanupSubscription(subscriptionId)
      return { unsubscribed: true }
    }
  })
]
