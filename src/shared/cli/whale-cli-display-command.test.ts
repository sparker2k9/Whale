import { describe, expect, it } from 'vitest'
import { WHALE_CLI_SHELL_LAUNCHER, whaleCliDisplayToolInput } from './whale-cli-display-command'

const launcher = WHALE_CLI_SHELL_LAUNCHER

describe('whaleCliDisplayToolInput', () => {
  it.each([
    ['input start', `${launcher} bot item list`, 'whale bot item list'],
    [
      'chain',
      `cd ~/home; ${launcher} a && ${launcher} b\nif ${launcher} c; then { ${launcher} d; }; fi`,
      'cd ~/home; whale a && whale b\nif whale c; then { whale d; }; fi'
    ],
    [
      'env assignment and timeout',
      `FOO=1 ${launcher} a; timeout 30 ${launcher} b`,
      'FOO=1 whale a; timeout 30 whale b'
    ],
    ['quoted env assignment', `FOO="a b" BAR='c' ${launcher} a`, `FOO="a b" BAR='c' whale a`],
    ['launcher in an assignment value', `FOO="${launcher}" ls`, `FOO="${launcher}" ls`],
    ['escaped separator', `echo \\; ${launcher} bot`, `echo \\; ${launcher} bot`],
    [
      'line continuation inside a quoted argument',
      `echo "first\\\n; ${launcher} bot"`,
      `echo "first\\\n; ${launcher} bot"`
    ],
    ['grep pattern', `rg -F '${launcher}' src`, `rg -F '${launcher}' src`],
    ['quoted argument', `echo "x; ${launcher} y"`, `echo "x; ${launcher} y"`],
    ['unclosed quote', `echo 'a; ${launcher} b`, `echo 'a; ${launcher} b`]
  ])('%s', (_case, input, expected) => {
    expect(whaleCliDisplayToolInput('Bash', input)).toBe(expected)
  })

  it('rewrites only for shell tools', () => {
    expect(whaleCliDisplayToolInput('Grep', `${launcher} bot`)).toBe(`${launcher} bot`)
    expect(whaleCliDisplayToolInput('exec_command', `${launcher} bot`)).toBe('whale bot')
  })
})
