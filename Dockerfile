FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package*.json ./
RUN npm ci
FROM deps AS web-build
COPY app ./app
COPY tsconfig.json next.config.mjs postcss.config.mjs ./
ARG ERP_API_URL=http://api:4000
ENV ERP_API_URL=$ERP_API_URL NEXT_TELEMETRY_DISABLED=1
RUN npm run build
FROM node:22-bookworm-slim AS web
WORKDIR /app
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000
COPY --from=web-build /app/.next/standalone ./
COPY --from=web-build /app/.next/static ./.next/static
USER node
CMD ["node","server.js"]
FROM deps AS api
WORKDIR /app
COPY api ./api
COPY db ./db
ENV NODE_ENV=production API_HOST=0.0.0.0 API_PORT=4000
USER node
CMD ["node","api/server.mjs"]
