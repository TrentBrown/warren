# Private, reviewed Linux base containing Python 3.11+, coreutils, Node,
# playwright-core, sandbox-capable Chromium and Codex CLI 0.177.1.
# Build only from a minimal context (see docs/uks-codex-qualification.md).
ARG QUALIFIED_BASE
FROM ${QUALIFIED_BASE}
COPY --chmod=0444 exercise.py worker.py wire.py probe.cjs /opt/
WORKDIR /opt
USER 1000:1000
RUN test "$(codex --version)" = 'codex-cli 0.177.1' && \
    /usr/bin/python3 -IB -c 'import sys; assert sys.version_info >= (3,11)' && \
    node -e 'require("playwright-core")' && test -x "$CHROME_BIN"
