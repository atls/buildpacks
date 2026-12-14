FROM run_image

USER root

RUN --mount=from=heroku,source=heroku-26-build,target=/build /build/setup.sh

RUN apt-get update && \
  apt-get install -y --no-install-recommends yq && \
  apt-get clean && \
  rm -rf /var/lib/apt/lists/*

ARG NODE_VERSION=""
ENV ATLS_NODE_MAJOR=${NODE_VERSION}

RUN if [ -n "${NODE_VERSION}" ]; then \
      mkdir -p /cnb/build-config/env && \
      printf '%s' "${NODE_VERSION}" > /cnb/build-config/env/ATLS_NODE_MAJOR.override; \
    fi

USER heroku

ENV CNB_USER_ID=1000 \
    CNB_GROUP_ID=1000 \
    CNB_STACK_ID=heroku-26
