# ── Stage 1: build ───────────────────────────────────────────────────────────
FROM node:22-alpine AS build

WORKDIR /app

# Optional build-time API base URL. Official production builds leave this empty so the
# PWA calls same-origin relative /v1/ via nginx -> http://iett-middle:8000.
ARG VITE_API_BASE_URL=""
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL

COPY package*.json ./
RUN npm ci --include=optional --no-audit --no-fund

COPY . .
RUN npm run build && rm -f dist/announcements.json

# ── Stage 2: serve ───────────────────────────────────────────────────────────
# Pinned >= 1.27.3 for OSS upstream `resolve` runtime DNS support.
FROM nginx:1.27.5-alpine AS serve

COPY --from=build /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY docker-entrypoint.d/40-runtime-config.sh /docker-entrypoint.d/40-runtime-config.sh
RUN mkdir -p /etc/nginx/snippets \
 && printf 'proxy_set_header X-IETT-Internal-Token "";\n' > /etc/nginx/snippets/iett-internal-token.conf \
 && chmod +x /docker-entrypoint.d/40-runtime-config.sh

EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
