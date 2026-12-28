# Build only in a clean context with the verified unmodified native Linux x64 CLI.
ARG BASE=python:3.13-slim-bookworm@sha256:e7eb637a371cde6969075753238611dfda78dc9eeea4b5790708ebf4f1addee7
FROM ${BASE}
ARG CLAUDE_SHA256
COPY --chmod=0555 claude /usr/local/bin/claude
COPY --chmod=0444 review.py provider.py packet.py /opt/
RUN test "${#CLAUDE_SHA256}" = 64 && echo "$CLAUDE_SHA256  /usr/local/bin/claude" | sha256sum -c -
USER 1000:1000
CMD ["/usr/local/bin/python3", "-IB", "/opt/review.py", "wait"]
