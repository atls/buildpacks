export const applicationLabels = (source = '', revision = '', version = '') => {
  if (!source && !revision) return undefined
  const url = URL.parse(source)
  if (
    url?.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    /[\s"'\\]/.test(source)
  ) {
    throw new Error('Image source must be an HTTPS URL without credentials, query or fragment')
  }
  if (!/^[a-f0-9]{40}$/.test(revision)) throw new Error('Image revision must be a full Git SHA')

  return [
    `org.opencontainers.image.source=${source}`,
    `org.opencontainers.image.revision=${revision}`,
    `org.opencontainers.image.version=${version || '""'}`,
  ].join(' ')
}
