import type { ImageRegistry } from './interfaces.ts'
import type { RegistryImage } from './interfaces.ts'

import { execFile }           from 'node:child_process'
import { promisify }          from 'node:util'

import { checkDigest }        from './references.ts'

const execute = promisify(execFile)
const versionAnnotation = 'org.opencontainers.image.version'
const sourceAnnotation = 'io.atls.release.source'
const typeAnnotation = 'io.atls.release.type'
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export const registry: ImageRegistry = {
  async inspect(image): Promise<RegistryImage | null> {
    try {
      const { stdout } = await execute('docker', [
        'buildx',
        'imagetools',
        'inspect',
        image,
        '--format',
        '{{json .Manifest}}',
      ])
      const descriptor: unknown = JSON.parse(stdout)
      if (!isRecord(descriptor)) throw new Error('Invalid registry descriptor')
      const digest = checkDigest(descriptor.digest)
      const repository = image.split('@')[0].replace(/:[^/:]+$/, '')
      const raw = await execute('docker', [
        'buildx',
        'imagetools',
        'inspect',
        `${repository}@${digest}`,
        '--raw',
      ])
      const manifest: unknown = JSON.parse(raw.stdout)
      if (!isRecord(manifest)) throw new Error('Invalid registry manifest')
      const annotations = isRecord(manifest.annotations) ? manifest.annotations : {}
      const source = annotations[sourceAnnotation]
      const version = annotations[versionAnnotation]
      const type = annotations[typeAnnotation]
      const release =
        typeof source === 'string' && typeof version === 'string' && typeof type === 'string'
          ? { source, version, type }
          : null
      const platforms = Array.isArray(manifest.manifests)
        ? manifest.manifests.flatMap((entry: unknown) => {
            if (!isRecord(entry) || !isRecord(entry.platform)) return []
            const { os, architecture } = entry.platform
            return typeof os === 'string' && typeof architecture === 'string'
              ? [`${os}/${architecture}`]
              : []
          })
        : []
      return { digest, release, platforms }
    } catch (error) {
      if (
        isRecord(error) &&
        error.code !== 'ENOENT' &&
        typeof error.stderr === 'string' &&
        /(?:MANIFEST_UNKNOWN|manifest unknown|: not found)(?:\s|$)/.test(error.stderr)
      )
        return null
      throw error
    }
  },
  async publishVersion(image, source, plan) {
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
  async updateChannel(image, source) {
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
