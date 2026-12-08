FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN if [ -f package-lock.json ]; then npm ci --no-audit --no-fund; else npm install --no-audit --no-fund; fi
COPY . .
RUN npm run build

FROM node:24-bookworm-slim
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8787 DATA_DIR=/app/data
WORKDIR /app
RUN mkdir -p /app/data && chown node:node /app/data
COPY --from=build /app/dist ./dist
COPY package.json server.mjs seed.mjs collections.mjs media.mjs ./
COPY src/collection-model.js ./src/
USER node
EXPOSE 8787
CMD ["node", "server.mjs"]
