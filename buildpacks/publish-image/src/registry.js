import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execute = promisify(execFile)
export const versionAnnotation = 'org.opencontainers.image.version'
export const sourceAnnotation = 'io.atls.release.source'
export const typeAnnotation = 'io.atls.release.type'

export const registry = {
  async inspect(image) {
    try {
      const { stdout } = await execute('docker', [
        'buildx',
        'imagetools',
        'inspect',
        image,
        '--format',
        '{{json .Manifest}}',
      ])
      const descriptor = JSON.parse(stdout)
      const raw = await execute('docker', [
        'buildx',
        'imagetools',
        'inspect',
        `${image.split('@')[0].replace(/:[^/:]+$/, '')}@${descriptor.digest}`,
        '--raw',
      ])
      return { ...JSON.parse(raw.stdout), digest: descriptor.digest }
    } catch (error) {
      if (
        error.code !== 'ENOENT' &&
        /(?:MANIFEST_UNKNOWN|manifest unknown|: not found)(?:\s|$)/.test(error.stderr ?? '')
      )
        return null
      throw error
    }
  },
  async version(image, source, plan) {
    await execute('regctl', [
      'image',
      'mod',
      source,
      '--to-oci',
      '--create',
      image,
      '--annotation',
      `${versionAnnotation}=${plan.version}`,
      '--annotation',
      `${sourceAnnotation}=${source}`,
      '--annotation',
      `${typeAnnotation}=${plan.type}`,
    ])
  },
  async tag(image, source) {
    await execute('docker', [
      'buildx',
      'imagetools',
      'create',
      '--prefer-index=false',
      '--tag',
      image,
      source,
    ])
  },
}

export const checkDigest = (digest) => {
  if (typeof digest !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(digest))
    throw new Error('Expected an immutable sha256 digest')
  return digest
}

export const checkRepository = (repository) => {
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
  ) {
    throw new Error('Expected an untagged registry repository')
  }
  return repository
}
