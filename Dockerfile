FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
COPY --from=build --chown=node:node /app/package.json /app/next.config.ts ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/.next ./.next
# Migrations-Runner für den Compose-Dienst migrate (läuft vor der App, siehe compose.yaml).
COPY --from=build --chown=node:node /app/supabase/migrations ./supabase/migrations
COPY --from=build --chown=node:node /app/scripts/migrate.ts ./scripts/migrate.ts
COPY --from=build --chown=node:node /app/src/lib/migrations/runner.ts ./src/lib/migrations/runner.ts
COPY --from=build --chown=node:node /app/src/lib/server/database-tls.ts ./src/lib/server/database-tls.ts
COPY --from=build --chown=node:node /app/src/lib/config-env.ts ./src/lib/config-env.ts
USER node
EXPOSE 3000
CMD ["node", "node_modules/next/dist/bin/next", "start"]
