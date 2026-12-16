FROM node:24-bookworm-slim AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package*.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/

FROM base AS build
RUN npm ci --no-audit --no-fund
COPY apps/api/ apps/api/
RUN npm run build -w api

FROM build AS web-build
COPY apps/web/ apps/web/
RUN npm run build -w web

FROM base AS api
RUN npm ci -w api --omit=dev --no-audit --no-fund && npm cache clean --force
ENV NODE_ENV=production
COPY --from=build /app/apps/api/dist apps/api/dist
COPY apps/api/migrations apps/api/migrations
USER node
WORKDIR /app/apps/api
CMD ["node","dist/server.js"]

FROM base AS web
RUN npm ci -w web --omit=dev --no-audit --no-fund && npm cache clean --force
ENV NODE_ENV=production
COPY --from=web-build --chown=node:node /app/apps/web/.next apps/web/.next
USER node
WORKDIR /app/apps/web
CMD ["node","../../node_modules/next/dist/bin/next","start","-H","0.0.0.0"]

FROM python:3.12-slim-bookworm AS python-build
COPY apps/analytics/requirements.lock /tmp/
RUN python -m venv /opt/venv && /opt/venv/bin/pip install --no-cache-dir -r /tmp/requirements.lock

FROM python:3.12-slim-bookworm AS analytics
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY --from=python-build /opt/venv /opt/venv
COPY apps/analytics/worksphere worksphere
USER 10001:10001
CMD ["/opt/venv/bin/uvicorn","worksphere.service:app","--host","0.0.0.0","--port","8100","--no-access-log"]
