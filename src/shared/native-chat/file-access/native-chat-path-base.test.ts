import { describe, expect, it } from 'vitest'
import { nativeChatPathBase } from './native-chat-path-base'

describe('nativeChatPathBase', () => {
  it.each([
    { launch: '/repo/pkg/app', expected: '/repo/pkg/app' },
    { launch: '/repo/', expected: null },
    { launch: '/outside/pkg', expected: null }
  ])(
    'resolves a chat’s relative paths from its sub-folder, not the workspace itself: %j',
    ({ launch, expected }) => {
      expect(nativeChatPathBase('/repo', launch)).toBe(expected)
    }
  )

  it.each([
    {
      name: 'multi-repo Task Folder root with no pinned launchDirectory',
      workspace: '/tasks/improve-mobile-chat-ui/whale',
      launch: null,
      taskFolderRoot: '/tasks/improve-mobile-chat-ui',
      expected: '/tasks/improve-mobile-chat-ui'
    },
    {
      name: 'trailing slash and whitespace around taskFolderRoot',
      workspace: '/tasks/improve-mobile-chat-ui/whale',
      launch: undefined,
      taskFolderRoot: '  /tasks/improve-mobile-chat-ui/  ',
      expected: '/tasks/improve-mobile-chat-ui/'
    },
    {
      name: 'Windows separators and drive casing on taskFolderRoot',
      workspace: 'C:\\tasks\\feat\\whale',
      launch: null,
      taskFolderRoot: 'c:/tasks/feat/',
      expected: 'c:/tasks/feat/'
    },
    {
      name: 'adopted sub-folder inside taskFolderRoot wins over taskFolderRoot',
      workspace: '/tasks/feat/whale',
      launch: '/tasks/feat/whale-cloud/app',
      taskFolderRoot: '/tasks/feat',
      expected: '/tasks/feat/whale-cloud/app'
    },
    {
      name: 'launchDirectory equal to taskFolderRoot keeps taskFolderRoot',
      workspace: '/tasks/feat/whale',
      launch: '/tasks/feat/',
      taskFolderRoot: '/tasks/feat',
      expected: '/tasks/feat'
    },
    {
      name: 'unrelated launchDirectory outside taskFolderRoot falls back to taskFolderRoot',
      workspace: '/tasks/feat/whale',
      launch: '/elsewhere/pkg',
      taskFolderRoot: '/tasks/feat',
      expected: '/tasks/feat'
    },
    {
      name: 'taskFolderRoot equal to workspacePath is ignored',
      workspace: '/tasks/feat',
      launch: null,
      taskFolderRoot: '/tasks/feat/',
      expected: null
    },
    {
      name: 'non-ancestor taskFolderRoot is ignored',
      workspace: '/tasks/feat/whale',
      launch: null,
      taskFolderRoot: '/other/feat',
      expected: null
    },
    {
      name: 'blank taskFolderRoot is ignored',
      workspace: '/tasks/feat/whale',
      launch: '/tasks/feat/whale/sub',
      taskFolderRoot: '   ',
      expected: '/tasks/feat/whale/sub'
    }
  ])('$name', ({ workspace, launch, taskFolderRoot, expected }) => {
    expect(nativeChatPathBase(workspace, launch, taskFolderRoot)).toBe(expected)
  })
})
