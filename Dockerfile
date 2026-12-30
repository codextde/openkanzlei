FROM oven/bun:1.5 AS build
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .
RUN bun run build

FROM oven/bun:1.5-slim
WORKDIR /app
ENV NODE_ENV=production DATA_DIR=/data HOST=0.0.0.0 PORT=4100
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production && mkdir /data && chown bun:bun /data
COPY --from=build /app/src ./src
COPY --from=build /app/dist ./dist
COPY docs/handbuch ./docs/handbuch
COPY LICENSE ./
USER bun
VOLUME /data
EXPOSE 4100
HEALTHCHECK --interval=30s --timeout=5s CMD ["bun", "-e", "const r = await fetch('http://127.0.0.1:' + process.env.PORT + '/api/system.status', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); process.exit(r.ok ? 0 : 1)"]
CMD ["bun", "src/server/main.ts"]
