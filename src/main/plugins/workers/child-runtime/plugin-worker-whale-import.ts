// No `node:module` import here: `whale plugin test` loads this on Node 20.6, which has no registerHooks.

export const isWhaleSpecifier = (specifier: string): boolean =>
  specifier === 'whale' || specifier.startsWith('whale/')

/** Why a worker cannot import `whale` at run time; `whale plugin test` says the same. */
export function pluginWorkerWhaleImportMessage(specifier: string): string {
  return `cannot import "${specifier}" at run time: it only provides types. Write \`import type { WhaleWorkerApi } from 'whale/worker'\` and use the \`whale\` object passed to activate(whale).`
}
