# Build only with a reviewed digest of Debian trixie-slim.
FROM debian:trixie-slim@sha256:353279db7fe205451ab3aaf24621c31ce51c344b72fc8a1e9e8003dc03833747
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends openssh-server mawk \
 && rm -rf /var/lib/apt/lists/* /etc/ssh/ssh_host_* \
 && groupadd --gid 1000 relay && useradd --uid 1000 --gid 1000 --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin relay \
 && install -d -m 0755 /run/sshd /etc/relay
COPY --chmod=0555 forwarder.sh /usr/local/bin/forwarder
USER 1000:1000
ENTRYPOINT ["/usr/local/bin/forwarder"]
