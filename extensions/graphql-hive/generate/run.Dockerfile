ARG base_image
FROM ${base_image}

USER root
RUN curl -fsSL https://graphql-hive.com/install-gateway.sh -o /tmp/install-gateway.sh && \
  cd /tmp && sh install-gateway.sh 3.1.0 && \
  install -m 0755 hive-gateway /usr/bin/hive-gateway && \
  rm install-gateway.sh hive-gateway

ARG user_id
USER ${user_id}
