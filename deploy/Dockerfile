# Stage 1: Cross-platform builder (runs natively on $BUILDPLATFORM; produces arch-independent JS/Web/templates)
FROM --platform=$BUILDPLATFORM node:24-bookworm-slim AS builder

WORKDIR /app

COPY package*.json ./
RUN npm ci --no-audit --no-fund

COPY tsconfig.json tsconfig.server.json ./
COPY src ./src
COPY web ./web
COPY templates ./templates
COPY config ./config
COPY scripts ./scripts

RUN npm run build:docker \
  && npm run build:web \
  && npm run init-templates

# Stage 2: Alpine slim production runtime (~480-550 MB unpacked; only sharp in node_modules)
FROM node:24-alpine AS runtime

RUN apk add --no-cache \
    chromium \
    nss \
    freetype \
    harfbuzz \
    fontconfig \
    ca-certificates \
    font-wqy-zenhei \
    ttf-freefont \
  && fc-cache -f \
  && rm -rf /var/cache/apk/* /tmp/*

ENV CHROME_PATH=/usr/bin/chromium
ENV PORT=3100
ENV NODE_ENV=production
ENV NODE_OPTIONS="--max-old-space-size=512"

WORKDIR /app

COPY --from=builder /app/dist/runtime-package.json ./package.json
RUN npm install --omit=dev --no-audit --no-fund --no-package-lock \
  && npm cache clean --force \
  && rm -rf /root/.npm /tmp/*

COPY --from=builder /app/dist/server ./dist/server
COPY --from=builder /app/dist/public ./dist/public
COPY --from=builder /app/templates ./templates
COPY --from=builder /app/templates ./templates-default
COPY --from=builder /app/config ./config
COPY deploy/docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh

RUN sed -i 's/\r$//' /usr/local/bin/docker-entrypoint.sh \
  && chmod +x /usr/local/bin/docker-entrypoint.sh \
  && mkdir -p .cache output

EXPOSE 3100

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3100) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
CMD ["node", "dist/server/index.cjs"]
