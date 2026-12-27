FROM python:3.13-slim-bookworm@sha256:e7eb637a371cde6969075753238611dfda78dc9eeea4b5790708ebf4f1addee7
WORKDIR /opt/egress
COPY --chmod=0444 snapshot.py tunnel.py proxy.py ./
USER 1000:1000
ENTRYPOINT ["/usr/local/bin/python3", "-IB", "/opt/egress/proxy.py"]
