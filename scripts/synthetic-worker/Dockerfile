# Disposable projects only. Build from the Warren repository root.
FROM oven/bun:1.3.14
USER root
RUN apt-get update && apt-get install -y --no-install-recommends git \
    && git config --system --add safe.directory /workspace \
    && git config --system --add safe.directory /fixtures/warren.git \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --ignore-scripts --production
COPY src ./src
WORKDIR /app/scripts/synthetic-worker
COPY scripts/synthetic-worker/worker.ts scripts/synthetic-worker/child.ts ./
COPY scripts/synthetic-worker/agent-package ./package.json
ENV HOME=/tmp GIT_ALLOW_PROTOCOL=file
USER 1000:1000
CMD ["bun", "run", "agent:run"]
