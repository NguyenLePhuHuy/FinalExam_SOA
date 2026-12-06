FROM node:20-alpine
WORKDIR /app
ENV SERVICE_NAME=interview-service
COPY interview-service/package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY common ./common
COPY interview-service/src ./src
USER node
EXPOSE 3004
CMD ["node", "src/server.js"]
