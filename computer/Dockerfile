FROM node:24-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
      bash ca-certificates chromium curl fonts-liberation fonts-noto-cjk fonts-noto-color-emoji fonts-noto-core git jq less openbox \
      procps python3 python3-pip python3-venv ripgrep tini unzip x11-xserver-utils x11vnc xclip xterm xvfb zip \
    && rm -rf /var/lib/apt/lists/*

RUN --mount=type=cache,target=/root/.cache/pip python3 -m venv /opt/venv \
    && /opt/venv/bin/pip install --timeout 120 --retries 10 "fastapi>=0.115" "uvicorn[standard]>=0.30" "playwright>=1.50"

# Engines. Pin with e.g. --build-arg CLAUDE_VERSION=2.1.358
# Claude Code's licence does not allow passing it on, so published images are built with CLAUDE_VERSION=none, and
# entrypoint.sh downloads it on the first start instead.
ARG CLAUDE_VERSION=latest
ARG CODEX_VERSION=latest
ARG OPENCODE_VERSION=latest
RUN --mount=type=cache,target=/root/.npm \
    if [ "$CLAUDE_VERSION" != none ]; then claude="@anthropic-ai/claude-code@${CLAUDE_VERSION}"; fi; \
    npm install -g --fetch-timeout=600000 --fetch-retries=5 --no-fund --no-audit \
      ${claude:-} @openai/codex@${CODEX_VERSION} opencode-ai@${OPENCODE_VERSION}

# Playwright's bundled Node needs this one, and Debian's own Node image leaves it out.
RUN apt-get update && apt-get install -y --no-install-recommends libatomic1 && rm -rf /var/lib/apt/lists/*

# agent runs what bots do; engine runs the CLIs and holds their sign-ins.
RUN useradd --create-home --uid 1101 --shell /bin/bash agent \
    && useradd --create-home --uid 1102 --shell /bin/bash engine && chmod 700 /home/engine

COPY chromium-policy.json /etc/chromium/policies/managed/muse.json
COPY . /opt/computer/
RUN chmod 755 /opt/computer/entrypoint.sh /opt/computer/open-url /opt/computer/chromium.sh \
    && ln -sf /opt/computer/open-url /usr/local/bin/xdg-open

WORKDIR /workspace
EXPOSE 7000
HEALTHCHECK --interval=10s --timeout=3s --start-period=30s CMD bash -c '</dev/tcp/127.0.0.1/7000'
ENTRYPOINT ["tini", "--", "/opt/computer/entrypoint.sh"]
