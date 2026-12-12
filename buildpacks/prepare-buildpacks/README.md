# Prepare Pinned Buildpack Packages

Download public CNB packages into the directory referenced by project.toml.
Each package requires its exact URL, SHA-256 checksum and local filename.
Choose the package for the build's target platform, not the runner's platform
when they differ. No registry account or token is needed.

```yaml
- uses: atls/buildpacks/buildpacks/prepare-buildpacks@<release>
  with:
    directory: prepared-app/.buildpacks
    packages: >-
      [{"name":"nodejs.cnb","url":"https://github.com/heroku/buildpacks-nodejs/releases/download/v5.9.4/heroku_nodejs_linux-amd64.cnb","sha256":"e5106c3a3028cacb31e09009e5569ee4bc6c9b0ba4ce0104d61f48b40430504c"}]
```

The corresponding project.toml entry remains native Pack configuration:

```toml
[[io.buildpacks.group]]
id = "heroku/nodejs"
uri = ".buildpacks/nodejs.cnb"
```

The action downloads and checks the whole batch before copying any package to
its destination. Existing files are never overwritten. On failure it removes
its temporary downloads and any files it created in that batch, preserving
pre-existing files. Downloads have a five-minute timeout and are not retried.

The directory output is an absolute path. The files output is a JSON array of
the verified package paths. Package files remain available for the following
build step; the action does not change project.toml or package contents.
