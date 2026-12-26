# Use a clean build context with these two files and the independently
# verified native Linux x64 executable. Supply a digest-pinned Python slim base.
ARG BASE=python:3.13-slim-bookworm@sha256:e7eb637a371cde6969075753238611dfda78dc9eeea4b5790708ebf4f1addee7
FROM ${BASE}
ARG CLAUDE_SHA256
COPY --chmod=0555 claude /usr/local/bin/claude
COPY --chmod=0444 session.py /opt/session.py
RUN test "${#CLAUDE_SHA256}" = 64 && echo "$CLAUDE_SHA256  /usr/local/bin/claude" | sha256sum -c -
USER 1000:1000
CMD ["/usr/local/bin/python3", "-IB", "/opt/session.py", "wait"]
