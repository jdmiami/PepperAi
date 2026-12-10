# Unified PepperAi Control Plane + 10-Foot Console OS UI + Netboot Asset Server
FROM node:22-alpine AS builder

RUN corepack enable && corepack prepare pnpm@12.21.0 --activate
WORKDIR /app

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY packages/shared/package.json packages/shared/
COPY apps/control-plane/package.json apps/control-plane/
COPY apps/console-ui/package.json apps/console-ui/

RUN pnpm install --frozen-lockfile

COPY packages/shared packages/shared
COPY apps/control-plane apps/control-plane
COPY apps/console-ui apps/console-ui

RUN pnpm build

FROM node:22-alpine AS runtime
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=4321
ENV PEPPER_OS_ASSETS_DIR=/app/os-assets

COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/shared ./packages/shared
COPY --from=builder /app/apps/control-plane ./apps/control-plane
COPY --from=builder /app/apps/console-ui/dist ./apps/console-ui/dist

RUN mkdir -p /app/apps/control-plane/data /app/os-assets

EXPOSE 4321
CMD ["node", "apps/control-plane/dist/index.js"]
