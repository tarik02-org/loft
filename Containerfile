# The image is the bundle (`pnpm bundle` makes it first) on the official Node image, with the programs that Loft runs.
# Not a SEA binary: its injected ELF layout is refused by some kernels' loaders (Oracle UEK 6.12 on aarch64). Node slim,
# not distroless: agents may work in it, if LOFT_LOCAL_ENVIRONMENT lets them. See docs/server/sandboxes.md.
#   pnpm bundle && podman build -t loft .     (or: docker build -t loft -f Containerfile .)

# It matches mise.toml. Bump the tag and its digest together.
FROM docker.io/library/node:26.13.1-slim@sha256:abe7e5a82b61a8ef67b315b85497c9e65173387ccf2f4a029248184b8e020be5 AS base

# `git` reads repositories of skills and `ssh` reaches environments. `curl` is for microsandbox on this server, whose
# installer needs it. `tini` ends what terminals leave behind: they outlive the program that started them.
RUN apt-get update \
  && apt-get install --yes --no-install-recommends ca-certificates curl git openssh-client tini \
  && rm -rf /var/lib/apt/lists/* \
  && install --directory --owner=node --group=node --mode=700 /data

# CI keeps what is above, as it is the same for each bundle.
FROM base

# Whoever unpacked the bundle may have kept its files for themselves, and `node` has to read them.
COPY --chmod=755 packages/server/dist/loft /app

LABEL org.opencontainers.image.licenses="MIT"

ARG LOFT_VERSION=dev
# Terminals take what is typed for ASCII without `LANG`.
ENV NODE_ENV=production \
  LANG=C.UTF-8 \
  LOFT_VERSION=${LOFT_VERSION} \
  LOFT_HOST=0.0.0.0 \
  LOFT_PORT=4400 \
  LOFT_DATA_DIR=/data \
  LOFT_WEB_DIR=/app/web \
  LOFT_LINK_DIR=/app/link \
  LOFT_PLUGINS_DIR=/app/plugins

USER node
WORKDIR /app/server
VOLUME /data
EXPOSE 4400
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.LOFT_PORT ?? 4400) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
ENTRYPOINT ["tini", "--"]
CMD ["node", "launcher.mjs"]
