# PayGuard web: build the SPA with Node 24, serve it with nginx (stable, alpine).
# Build context: web/
#   docker build -t payguard/web:local web
#   docker run -p 3000:80 -e KEYCLOAK_URL=http://localhost:8180 -e GATEWAY_UPSTREAM=http://host.docker.internal:8080 payguard/web:local

############################
# 1) Build
############################
FROM node:24-alpine AS build
WORKDIR /app

ENV CI=true \
    NPM_CONFIG_AUDIT=false \
    NPM_CONFIG_FUND=false \
    NPM_CONFIG_UPDATE_NOTIFIER=false

# Install dependencies first for better layer caching. Use the lockfile when it is committed.
COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci; else npm install; fi

COPY . .
RUN npm run build

############################
# 2) Runtime
############################
FROM nginx:stable-alpine AS runtime

LABEL org.opencontainers.image.title="payguard-web" \
      org.opencontainers.image.description="PayGuard React SPA served by nginx" \
      org.opencontainers.image.licenses="MIT"

# Runtime configuration (see README). config.js is regenerated from these on every start.
# Every ${VAR} used in nginx/default.conf.template must have a default here: envsubst only replaces
# variables that exist, and nginx would reject a leftover ${VAR}.
ENV KEYCLOAK_URL=http://localhost:8180 \
    KEYCLOAK_REALM=payguard \
    KEYCLOAK_CLIENT_ID=payguard-web \
    GATEWAY_UPSTREAM=http://api-gateway:8080 \
    PAYGUARD_ENVIRONMENT=local \
    PAYGUARD_CSP_CONNECT_EXTRA="" \
    NGINX_PORT=80

# Non-root friendly: everything nginx writes at runtime is owned by the unprivileged `nginx` user
# (uid 101, gid 101; group-writable for arbitrary-uid platforms), and the pid file lives in /tmp.
# The image still works as root by default; run it with `--user 101` (and NGINX_PORT=8080 where
# binding to port 80 is not permitted) for a fully unprivileged container.
RUN set -eux; \
    rm -f /etc/nginx/conf.d/default.conf; \
    rm -rf /usr/share/nginx/html/*; \
    mkdir -p /etc/nginx/snippets; \
    sed -i -E 's#^([[:space:]]*)pid[[:space:]]+[^;]+;#\1pid /tmp/nginx.pid;#' /etc/nginx/nginx.conf; \
    chown -R nginx:nginx /var/cache/nginx /etc/nginx/conf.d /usr/share/nginx/html; \
    chmod -R g+rwX /var/cache/nginx /etc/nginx/conf.d /usr/share/nginx/html

COPY nginx/default.conf.template /etc/nginx/templates/default.conf.template
COPY nginx/snippets/ /etc/nginx/snippets/
COPY nginx/40-runtime-config.sh /docker-entrypoint.d/40-runtime-config.sh
# Strip Windows line endings in case the repo was checked out with CRLF, and make the hook executable.
RUN sed -i 's/\r$//' /docker-entrypoint.d/40-runtime-config.sh /etc/nginx/templates/default.conf.template /etc/nginx/snippets/*.conf \
 && chmod 0755 /docker-entrypoint.d/40-runtime-config.sh

COPY --from=build --chown=nginx:nginx /app/dist /usr/share/nginx/html

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null "http://127.0.0.1:${NGINX_PORT}/healthz" || exit 1
