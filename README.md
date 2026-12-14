# ATLS Buildpacks

Public Cloud Native Buildpacks images for Yarn Plug'n'Play workspaces and Python
applications using uv.

## Build A Node.js Application

The application needs a start script. A build script is optional.

Choose a release from [Releases](https://github.com/atls/buildpacks/releases) and
use the same version for the builder and buildpack. For Node 26:

```bash
version=2.0.0
pack build my-app \
  --builder ghcr.io/atls/builder-base:26-${version} \
  --buildpack ghcr.io/atls/buildpack-yarn-workspace:${version} \
  --trust-builder \
  --trust-extra-buildpacks
```

For Node 24, replace 26 in the builder tag with 24.

The builder selects the Node.js line. The buildpack supports both committed
local Yarn caches and global caching. Yarn configures Plug'n'Play; the start
script does not need to repeat its loader flags.

## Select A Workspace

Run Pack from the project root and pass the exact workspace name:

```bash
version=2.0.0
pack build my-app \
  --builder ghcr.io/atls/builder-base:24-${version} \
  --buildpack ghcr.io/atls/buildpack-yarn-workspace:${version} \
  --env WORKSPACE=@example/app \
  --trust-builder \
  --trust-extra-buildpacks
```

The selected workspace supplies start and, when needed, build. The root package
does not need either script. Production dependencies declared at the root remain
available to application workspaces.

Omit WORKSPACE to build and start the root workspace, including a root without
a package name.

## Build A Python Application

Use the Python builder with pyproject.toml, uv.lock and .python-version.
Set the launch command in a Procfile:

```text
web: python app.py
```

```bash
pack build my-app \
  --builder ghcr.io/atls/builder-python:latest \
  --trust-builder
```

## Images And Tags

| Image                                 | Purpose                                                    |
| ------------------------------------- | ---------------------------------------------------------- |
| ghcr.io/atls/builder-base             | Node.js builder, tagged as Node-line plus release version. |
| ghcr.io/atls/buildpack-yarn-workspace | Yarn workspace buildpack, tagged with the release version. |
| ghcr.io/atls/builder-python           | Python and uv builder.                                     |
| ghcr.io/atls/stack-node               | Node builder's build and run images.                       |

The supported platforms are linux/amd64 and linux/arm64. Node.js lines are 24
and 26.

Application processes run as the non-root heroku user, with UID/GID 1000, on
the Heroku Ubuntu stack.

Versioned Node references use these forms:

- ghcr.io/atls/builder-base:24-2.0.0
- ghcr.io/atls/builder-base:26-2.0.0
- ghcr.io/atls/buildpack-yarn-workspace:2.0.0
- ghcr.io/atls/stack-node:build-24-2.0.0
- ghcr.io/atls/stack-node:run-24-2.0.0

A digest can pin any image to its exact content. Existing numeric-only channels
such as builder-base:24 and buildpack-yarn-workspace:24 belong to the previous
interface; use versioned references when adopting this major release.

## GitHub Actions

The [application images action](images/README.md) selects image targets, prepares
pinned CNB packages, builds candidates and releases verified images. It supports
both Yarn workspaces and prepared projects with a native project.toml.

## Registry

- [Node builder](https://github.com/orgs/atls/packages/container/package/builder-base)
- [Yarn workspace buildpack](https://github.com/orgs/atls/packages/container/package/buildpack-yarn-workspace)
- [Python builder](https://github.com/orgs/atls/packages/container/package/builder-python)
- [Node stack](https://github.com/orgs/atls/packages/container/package/stack-node)
