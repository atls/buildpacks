# Build Or Publish CNB Images

Use this action with Pack, Docker and a trusted builder already installed.
Registry publication also requires Docker authentication and Docker Buildx.

## Prepared Projects

Supply the directory containing project.toml. Pack reads its buildpack group,
build environment and file filters unchanged. No Yarn workspace or explicit
buildpack is required. The run image may be pinned by digest.

For a pull request, build a local image without logging in to a registry or
providing production credentials:

```yaml
- uses: atls/buildpacks/buildpacks/publish-image@<release>
  id: build
  with:
    path: prepared-app
    builder: ghcr.io/example/builder@sha256:<digest>
    runImage: ghcr.io/example/run@sha256:<digest>
    trustExtraBuildpacks: 'true'
    image: local/app:check
    publish: 'false'
```

The image output names the local image. Run application checks against it on the
same Docker daemon. A failed Pack build fails the action. Local mode rejects
release inputs and additional publication tags.

For a release, replace image and publish with the release inputs:

```yaml
- uses: atls/buildpacks/buildpacks/publish-image@<release>
  id: candidate
  with:
    path: prepared-app
    builder: ghcr.io/example/builder@sha256:<digest>
    runImage: ghcr.io/example/run@sha256:<digest>
    trustExtraBuildpacks: 'true'
    repository: ghcr.io/example/app
    releaseType: stable
    releaseVersion: 1.0.0
```

The image output is pinned by digest. Verify that candidate before passing its
release output to [Release verified images](../release-images/action.yml).
The releases input there takes a JSON array, even for one image. The calling
workflow must serialize publication of the same repositories. Release kinds,
version checks and permitted channels belong to that shared release contract;
this build action does not publish final versions or advance channels.

Use buildEnv for additional newline-separated build variables. They are passed
through a private temporary file, removed on both success and failure. Do not
provide production secrets to untrusted pull request builds.

Only set trustExtraBuildpacks for buildpacks you trust. Pack otherwise runs
separate lifecycle phases and may fetch its default lifecycle image from
Docker Hub, even though the builder is trusted. The explicit opt-in lets Pack
use the lifecycle included in the builder with the additional buildpacks.

For local packages referenced by project.toml, run
[Prepare pinned buildpack packages](../prepare-buildpacks/README.md) first.
Remote package URIs supported by Pack also work; this action does not rewrite
the descriptor or choose package versions.

## Yarn Workspaces

Existing callers keep workspace, builder, buildpack, image and latestImage.
There are no new required inputs. Do not combine workspace or buildpack with
path: the prepared-project route must keep its native group.
