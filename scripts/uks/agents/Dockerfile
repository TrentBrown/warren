# Supply the two verified, standalone Linux binaries in a clean build context.
FROM python:3.13-slim-bookworm@sha256:e7eb637a371cde6969075753238611dfda78dc9eeea4b5790708ebf4f1addee7
ARG CLAUDE_SHA256
ARG CODEX_SHA256
COPY --chmod=0555 claude codex /usr/local/bin/
COPY --chmod=0444 worker.py native.py wire.py /opt/
RUN test "${#CLAUDE_SHA256}" = 64 && test "${#CODEX_SHA256}" = 64 && \
    echo "$CLAUDE_SHA256  /usr/local/bin/claude" | sha256sum -c - && \
    echo "$CODEX_SHA256  /usr/local/bin/codex" | sha256sum -c -
USER 1000:1000
CMD ["/usr/local/bin/python3", "-IB", "/opt/worker.py", "wait"]
