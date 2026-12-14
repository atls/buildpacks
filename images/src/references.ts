export const checkDigest = (digest: unknown): string => {
  if (typeof digest !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(digest))
    throw new Error('Expected an immutable sha256 digest')
  return digest
}

export const checkRepository = (repository: unknown): string => {
  if (typeof repository !== 'string') throw new Error('Expected an untagged registry repository')
  const parsed = URL.parse(`https://${repository}`)
  if (
    !parsed ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    `${parsed.host}${parsed.pathname}` !== repository ||
    !parsed.pathname
      .slice(1)
      .split('/')
      .every((part) => /^[a-z0-9][a-z0-9._-]*$/.test(part))
  )
    throw new Error('Expected an untagged registry repository')
  return repository
}
