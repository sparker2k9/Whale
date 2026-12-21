import type { PiAgentKind } from '../../../shared/agent-launch/catalog/pi-agent-kind'

export const WHALE_PI_PREFILL_EXTENSION_FILE = 'whale-prefill.ts'

// Keep draft variables agent-specific so Pi and OMP cannot consume each other's prefill.
type PrefillAgentKind = Exclude<PiAgentKind, 'prime-agent'>

const PREFILL_ENV_VAR_BY_KIND: Record<PrefillAgentKind, string> = {
  pi: 'WHALE_PI_PREFILL',
  omp: 'WHALE_OMP_PREFILL'
}

export function getPiPrefillExtensionSource(kind: PrefillAgentKind): string {
  return ['export default function (pi) {', ...getPiPrefillHandlerSourceLines(kind), '}', ''].join(
    '\n'
  )
}

export function getPiPrefillHandlerSourceLines(
  kind: PrefillAgentKind,
  wrapInStatusOwner = false
): string[] {
  const envVar = PREFILL_ENV_VAR_BY_KIND[kind]
  const register = wrapInStatusOwner && kind === 'omp' ? 'onStatus' : 'pi.on'
  return [
    `  ${register}('session_start', async (event, ctx) => {`,
    '    if (!process.env.WHALE_PANE_KEY || ctx?.hasUI === false) return',
    ...(kind === 'pi' ? ["    if (event.reason !== 'startup') return"] : []),
    `    const prefill = process.env.${envVar}`,
    "    if (!prefill || typeof ctx?.ui?.setEditorText !== 'function') return",
    `    delete process.env.${envVar}`,
    '    try {',
    '      ctx.ui.setEditorText(prefill)',
    '    } catch {}',
    '  })'
  ]
}
