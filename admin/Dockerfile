FROM node:24-alpine

WORKDIR /app

# install deps first for layer caching
COPY package.json package-lock.json* ./
RUN npm install --omit=dev --no-audit --no-fund && npm cache clean --force

COPY src ./src
COPY tsconfig.json ./tsconfig.json

ENV NODE_ENV=production
ENV PORT=7777
ENV HOST=0.0.0.0
ENV JOBSIMPLE_PAGE_TYPES_DIR=/app/page-types
ENV CLAUDE_PROXY_URL=http://host.docker.internal:8801

EXPOSE 7777

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:7777/ >/dev/null 2>&1 || exit 1

CMD ["npx", "tsx", "src/server.tsx"]
