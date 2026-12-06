FROM node:20-alpine
WORKDIR /app
ENV SERVICE_NAME=api-gateway
COPY api-gateway/package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY common ./common
COPY api-gateway/src ./src
COPY api-gateway/openapi.yaml ./openapi.yaml
USER node
EXPOSE 8080
CMD ["node", "src/server.js"]
