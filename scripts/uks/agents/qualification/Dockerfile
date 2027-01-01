# Trusted Linux base with the standalone executor and browser dependencies.
ARG QUALIFIED_BASE
FROM ${QUALIFIED_BASE}
COPY --chmod=0444 exercise.py worker.py wire.py page.py observer.py probe.cjs /opt/
WORKDIR /opt
USER 1000:1000
RUN /usr/bin/python3 -B -c 'import worker; worker.executor()' && \
    /usr/bin/python3 -IB -c 'import sys; assert sys.version_info >= (3,11)' && \
    test -x "$CHROME_BIN" && node -e 'require("playwright-core")' && \
    node --check probe.cjs && command -v sha256sum && command -v cut && command -v grep
