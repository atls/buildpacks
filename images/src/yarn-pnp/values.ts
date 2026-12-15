export const record = (value: unknown) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Expected a Yarn data record')
  }
  return value as Record<string, unknown>
}

export const array = (value: unknown): ReadonlyArray<unknown> => {
  if (!Array.isArray(value)) throw new Error('Expected a Yarn data array')
  return value
}

export const pair = (value: unknown) => {
  const tuple = array(value)
  if (tuple.length !== 2) throw new Error('Expected a Yarn data pair')
  return tuple
}

export const stable = (value: unknown): string =>
  JSON.stringify(value, (_key, item: unknown) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => Number(a > b) - Number(a < b)))
      : item)
