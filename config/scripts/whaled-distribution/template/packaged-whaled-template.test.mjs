import { createRequire } from 'node:module'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const { whaledTemplateMacEntitlements } = require('./packaged-whaled-template.cjs')

const ENTITLEMENTS = '/repo/resources/build/entitlements.mac.plist'
const TEMPLATE_DIR = join('/app/Contents/Resources', 'whaled-template')

describe('whaledTemplateMacEntitlements', () => {
  it('gives the whaled server binary the app entitlements', () => {
    const whaled = join(TEMPLATE_DIR, 'targets', 'darwin-arm64', 'whaled')
    expect(whaledTemplateMacEntitlements(whaled, ENTITLEMENTS)).toBe(ENTITLEMENTS)
  })

  it('signs other template binaries with default entitlements', () => {
    for (const path of [
      join('/app/Contents/Resources', 'ripgrep', 'darwin-arm64', 'rg'),
      join(TEMPLATE_DIR, 'targets', 'darwin-x64', 'whaled-browser'),
      join(TEMPLATE_DIR, 'targets', 'darwin-x64', 'whaled.node'),
      join(TEMPLATE_DIR, 'whaled', 'addon.node')
    ]) {
      expect(whaledTemplateMacEntitlements(path, ENTITLEMENTS)).toBeUndefined()
    }
  })
})
