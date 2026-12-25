FROM node:24.18.0-trixie-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/admin-web/package.json apps/admin-web/
COPY packages/business-contracts/package.json packages/business-contracts/
COPY packages/ui/package.json packages/ui/
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund --maxsockets=4 --prefer-offline && node --input-type=module -e "import 'rolldown'; import '@tailwindcss/vite'"
COPY . .
RUN npm run build

FROM node:24.18.0-trixie-slim AS runtime
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends postgresql-client-17 ca-certificates && rm -rf /var/lib/apt/lists/*
COPY deploy/backup.sh deploy/backup.sh
RUN test -r deploy/backup.sh && sh -n deploy/backup.sh
COPY --from=build /app/dist ./dist
USER 33:33
CMD ["node","dist/server.mjs"]
