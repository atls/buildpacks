FROM run_image

USER root

RUN --mount=from=heroku,source=heroku-26-build,target=/build /build/setup.sh

RUN apt-get update && \
  apt-get install -y --no-install-recommends yq && \
  apt-get clean && \
  rm -rf /var/lib/apt/lists/*

USER heroku

ARG NODE_VERSION=""
ENV ATLS_NODE_MAJOR=${NODE_VERSION}

ENV CNB_USER_ID=1000 \
    CNB_GROUP_ID=1000 \
    CNB_STACK_ID=heroku-26
