FROM node:20-alpine
WORKDIR /app
ENV SERVICE_NAME=notification-service
COPY notification-service/package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY common ./common
COPY notification-service/src ./src
USER node
EXPOSE 3006
CMD ["node", "src/server.js"]
