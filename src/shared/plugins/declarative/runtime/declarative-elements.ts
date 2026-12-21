/** JSX element factory for the guest `whale` module. Elements are plain data until rendered. */

export const WHALE_ELEMENT = Symbol.for('whale.declarative.element')
export const Fragment = Symbol.for('whale.declarative.fragment')

export type WhaleProps = Record<string, unknown>
/** Loosely typed on purpose: author-facing prop types live in the published `whale` typings. */
export type WhaleComponent = (props: WhaleProps) => unknown
export type WhaleElementType = string | typeof Fragment | WhaleComponent

export type WhaleElement = {
  readonly $$typeof: typeof WHALE_ELEMENT
  readonly type: WhaleElementType
  readonly props: WhaleProps
  readonly key: string | undefined
}

export function isWhaleElement(value: unknown): value is WhaleElement {
  return (
    typeof value === 'object' &&
    value !== null &&
    '$$typeof' in value &&
    value.$$typeof === WHALE_ELEMENT
  )
}

function createElement(type: WhaleElementType, props: WhaleProps, key: unknown): WhaleElement {
  return Object.freeze({
    $$typeof: WHALE_ELEMENT,
    type,
    props,
    key: key === undefined || key === null ? undefined : String(key)
  })
}

/** Automatic runtime (`jsx`/`jsxs`/`jsxDEV`): children arrive inside `props`. */
export function jsx(type: WhaleElementType, props: WhaleProps | null, key?: unknown): WhaleElement {
  const { key: propKey, ...rest } = props ?? {}
  return createElement(type, rest, key ?? propKey)
}

/** Classic runtime (`h`, `jsxFactory`): children arrive as trailing arguments. */
export function h(
  type: WhaleElementType,
  props: WhaleProps | null,
  ...children: unknown[]
): WhaleElement {
  const { key, ...rest } = props ?? {}
  if (children.length > 0) {
    rest.children = children.length === 1 ? children[0] : children
  }
  return createElement(type, rest, key)
}
