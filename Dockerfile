# Builds the app and runs the whiteboard server (app + sync rooms) in one container.
#   docker build -t whiteboard .
#   docker run -p 1234:1234 -v whiteboard-data:/data whiteboard

ARG NODE_IMAGE=node:22-alpine

FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM ${NODE_IMAGE}
ENV NODE_ENV=production \
    PORT=1234 \
    HOST=0.0.0.0 \
    DATA_DIR=/data
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server ./server
COPY src ./src
COPY --from=build /app/dist ./dist
RUN apk add --no-cache su-exec && mkdir -p /data && chown node:node /data
VOLUME /data
EXPOSE 1234
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD wget -qO- "http://127.0.0.1:${PORT}/healthz" || exit 1
# Hosted volumes mount root-owned: hand /data to `node`, then run as `node`.
CMD ["sh", "-c", "chown -R node:node \"$DATA_DIR\" && exec su-exec node node server/index.js"]
