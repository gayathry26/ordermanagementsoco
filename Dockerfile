FROM node:24-bookworm-slim

ENV NODE_ENV=production
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

COPY server.js ./
COPY src ./src
COPY database ./database
COPY public ./public

USER node
EXPOSE 8080
STOPSIGNAL SIGTERM
CMD ["node", "server.js"]
