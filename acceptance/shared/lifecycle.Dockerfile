FROM gcr.io/distroless/static-debian12:nonroot
WORKDIR /layers
LABEL io.buildpacks.lifecycle.version="0.21.26" \
      io.buildpacks.lifecycle.apis='{"buildpack":{"deprecated":[],"supported":["0.7","0.8","0.9","0.10","0.11","0.12"]},"platform":{"deprecated":[],"supported":["0.7","0.8","0.9","0.10","0.11","0.12","0.13","0.14","0.15"]}}'
ADD lifecycle.tgz /cnb/
