# The control plane: the exported UI plus the Python server that serves it.
FROM node:24-bookworm-slim AS web
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund --fetch-timeout=600000
COPY . .
RUN npm run build

FROM python:3.13-slim-bookworm
COPY --from=ghcr.io/astral-sh/uv:0.9 /uv /uvx /usr/local/bin/
# Node is here so stdio MCP connectors started with npx work, next to uvx.
COPY --from=web /usr/local/bin/node /usr/local/bin/node
COPY --from=web /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/npm
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
    && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx \
    && useradd --create-home --uid 1000 muse

WORKDIR /srv
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_HTTP_TIMEOUT=300 PYTHONUNBUFFERED=1
COPY server/pyproject.toml server/uv.lock ./
RUN --mount=type=cache,target=/root/.cache/uv uv sync --frozen --no-dev --no-install-project
COPY server/muse ./muse
COPY server/entrypoint.sh /entrypoint.sh
COPY --from=web /app/out ./ui
RUN chmod 755 /entrypoint.sh

ENV MUSE_DATA_DIR=/data MUSE_STATIC_DIR=/srv/ui PATH=/srv/.venv/bin:$PATH
EXPOSE 8000
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s \
  CMD python -c "import urllib.request as u; u.urlopen('http://127.0.0.1:8000/api/auth', timeout=2)"
ENTRYPOINT ["/entrypoint.sh"]
