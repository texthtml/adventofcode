# SWI-Prolog base + the other solution languages + Node to serve the UI.
# The app code itself is bind-mounted (see compose.yaml), so editing the
# server/UI only needs a container restart, not a rebuild.
FROM swipl:10.1.21

# nodejs:  the server, and JavaScript solutions
# binutils: swipl shells out to addr2line when building error backtraces
# rustc (+ gcc to link), php-cli, lua5.4: the other solution languages
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      nodejs ca-certificates binutils \
      rustc php-cli lua5.4 \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /aoc
ENV PORT=8080 RUN_TIMEOUT_SECONDS=60
EXPOSE 8080
CMD ["node", "/aoc/server/server.js"]
