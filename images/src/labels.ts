import { downloadPackages } from '../../buildpacks/index.ts'

const imageLabelsRelease =
  'https://github.com/paketo-buildpacks/image-labels/releases/download/v4.14.9'
const imageLabelsPackages = {
  amd64: {
    name: 'image-labels-4.14.9.cnb',
    sha256: 'ef65784f944f10d1166674c81b42d05766052d2b7a729c8ae16f4e789284977b',
  },
  arm64: {
    name: 'image-labels-4.14.9-linux-arm64.cnb',
    sha256: 'dadff2c08f580624f42b0d91a82c4e625291c499928a508174ed31bedc55126c',
  },
}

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

export const downloadImageLabels = async (directory: string, platform: string) => {
  if (platform !== 'linux/amd64' && platform !== 'linux/arm64') {
    throw new Error('Application image labels require Linux AMD64 or ARM64')
  }
  const asset = platform === 'linux/amd64' ? imageLabelsPackages.amd64 : imageLabelsPackages.arm64
  const { files } = await downloadPackages({
    directory,
    packages: [{ ...asset, url: `${imageLabelsRelease}/${asset.name}` }],
  })
  return files[0]
}
