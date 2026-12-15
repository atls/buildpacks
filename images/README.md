# Application Images

Use the images action to select targets, build application images and release
verified candidates. Pack and Docker must be available for builds. Publication
requires registry authentication and Docker Buildx.

## Operations

| Operation | Inputs                                                          | Outputs          |
| --------- | --------------------------------------------------------------- | ---------------- |
| select    | base and targets, or the existing include/exclude filters       | matrix           |
| packages  | directory and packages                                          | directory, files |
| build     | builder with either a Yarn buildpack or a prepared project path | image, release   |
| release   | releases containing verified candidate records                  | releases         |

Each invocation performs one operation. Building a candidate does not promote
release channels. The caller verifies the candidate before invoking release.

## Yarn PnP Target Selection

Set `dependencyGraph: yarn-pnp` with explicit targets whose workspace names
match the Yarn 4 project. The action selects targets that match the path masks
or depend on changed workspaces or packages. It reads both committed snapshots
of the Yarn lockfile and PnP data without executing files from the app.

Keep path masks for shared build inputs not represented by Yarn, such as
compiler configuration, build scripts and generated schemas. The selector
interprets changes to the root lockfile and PnP data as dependency changes;
it falls back to selecting all eligible targets if the graph cannot be read.
Without the opt-in, path selection is unchanged.

## Prepared Projects

Pass the directory containing project.toml. Pack keeps its native buildpack
group, environment and file filters. Do not combine path with workspace or
buildpack. A run image may be pinned by digest.

For a pull request, build locally without registry login or production credentials:

```yaml
- uses: atls/buildpacks/images@buildpack-root-2.0.0
  id: build
  with:
    operation: build
    path: prepared-app
    builder: ghcr.io/example/builder@sha256:<digest>
    runImage: ghcr.io/example/run@sha256:<digest>
    trustExtraBuildpacks: 'true'
    image: example.invalid/app:check
    publish: 'false'
```

The image output names the local image on the same Docker daemon. Local builds
reject publication inputs.

For packages referenced by local paths in project.toml, first invoke packages
with a destination directory and a JSON array of records:

```json
[
  {
    "name": "node.cnb",
    "url": "https://example.invalid/node.cnb",
    "sha256": "<64 lowercase hexadecimal characters>"
  }
]
```

Downloads are checksum-verified. Existing files are not overwritten. The caller
selects and pins package versions; the action does not rediscover them.

## Yarn Workspaces

Supply builder and buildpack. workspace selects an exact application workspace;
omitting it selects the root workspace. The start script is required.

Use image and publish: false for a local check. The explicit image/latestImage
publication form remains available for callers using that interface. Do not mix
it with release inputs.

## Release Candidates

Use repository, releaseType and releaseVersion instead of image/latestImage.
The five release types are pre-alpha, alpha, pre-beta, beta and stable.
stableLatest is an explicit opt-in, disabled by default.

The image output contains the candidate digest. After consumer verification,
pass the release output as an element of the releases JSON array:

```yaml
- uses: atls/buildpacks/images@buildpack-root-2.0.0
  with:
    operation: release
    releases: '[${{ steps.candidate.outputs.release }}]'
```

The calling workflow must serialize releases of the same repositories. Exact
versions cannot be replaced with different content. Older releases do not rewind
newer channels.

## Build Inputs

buildEnv accepts newline-separated build variables. They are passed through a
private temporary file, removed after success or failure.

Only enable trustExtraBuildpacks for buildpacks you trust. It allows Pack to use
the builder's lifecycle with additional buildpacks instead of fetching its
default lifecycle image from Docker Hub.
