# The WhatsApp gateway. Build and run with: docker compose up -d --build
FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production DATA_DIR=/data
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY src ./src
# The encrypted WhatsApp links live in /data: mount a volume there so they survive updates.
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
CMD ["node", "src/main.ts"]
