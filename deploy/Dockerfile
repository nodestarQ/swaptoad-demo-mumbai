# The relayer, with the web build baked in. Build context is the repo root:
#   docker compose -f deploy/compose.yml build
# Node and pnpm live in here, the host only needs Docker.
FROM node:24-slim

RUN corepack enable
WORKDIR /app

# only what the relayer and the web app need: no hardhat, no contracts toolchain
COPY . .
RUN pnpm install --frozen-lockfile --filter "@swaptoad/relayer..." --filter "@swaptoad/web..."

ARG DEPLOYMENT=sepolia
RUN VITE_DEPLOYMENT=${DEPLOYMENT} pnpm --filter @swaptoad/web build

ENV DEPLOYMENT=${DEPLOYMENT} \
    PORT=8787 \
    TRUST_PROXY=1 \
    LOG_CHUNK=10

WORKDIR /app/relayer
# hands the web build to nginx through a shared folder, then runs the relayer
CMD ["sh", "-c", "cp -r /app/web/dist/. /srv/web/ && exec node src/server.ts"]
