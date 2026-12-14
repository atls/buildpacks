ARG base_image
FROM ${base_image}

RUN curl -sSL https://graphql-hive.com/install-gateway.sh | sh && mv /hive-gateway /usr/bin

ARG user_id
USER ${user_id}
