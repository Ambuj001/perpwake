FROM node:22-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY api/login.js ./api/login.js
COPY src ./src
COPY agent ./agent
COPY harness ./harness
COPY worker ./worker
ENV PORT=8080 BIND_HOST=0.0.0.0 SHADOW_DB=/data/shadow.sqlite
RUN mkdir /data && chown node:node /data
USER node
CMD ["node","worker/service.js"]
