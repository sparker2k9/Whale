import { afterEach, expect, it, vi } from 'vitest'
import { requestOldWhaleChatDeletion } from './DeleteOldWhaleChatsDialog'
import type { OldWhaleChatsDeletion } from '../../../../shared/workspace-cleanup/old-whale-chats'

const settings = vi.hoisted(() => ({ deleteWhaleChatsWithWorkspace: true }))
vi.mock('@/store/index', () => ({ useAppStore: { getState: () => ({ settings }) } }))

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  settings.deleteWhaleChatsWithWorkspace = true
})

it('keeps the outcome uncertain when the setting write outlasts the renderer deadline', async () => {
  vi.useFakeTimers()
  settings.deleteWhaleChatsWithWorkspace = false
  const reply = Promise.withResolvers<{ ok: true; result: OldWhaleChatsDeletion }>()
  vi.stubGlobal('window', { api: { runtime: { call: () => reply.promise } } })
  const result = requestOldWhaleChatDeletion('preview')
  await vi.advanceTimersByTimeAsync(600_000)
  settings.deleteWhaleChatsWithWorkspace = true
  reply.resolve({ ok: true, result: { status: 'done', deleted: 1, bytes: 1024, left: 0 } })
  expect(await result).toEqual({ status: 'reply-unknown' })
})

it('reports uncertainty when the host reply is missing even with the setting on', async () => {
  vi.useFakeTimers()
  const reply = Promise.withResolvers<{ ok: true; result: OldWhaleChatsDeletion }>()
  vi.stubGlobal('window', { api: { runtime: { call: () => reply.promise } } })
  const result = requestOldWhaleChatDeletion('preview')
  await vi.advanceTimersByTimeAsync(600_000)
  expect(await result).toEqual({ status: 'reply-unknown' })
  reply.resolve({ ok: true, result: { status: 'done', deleted: 1, bytes: 1024, left: 0 } })
})
