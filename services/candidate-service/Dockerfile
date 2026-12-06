FROM node:20-alpine
WORKDIR /app
ENV SERVICE_NAME=candidate-service
COPY candidate-service/package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY common ./common
COPY candidate-service/src ./src
USER node
EXPOSE 3003
CMD ["node", "src/server.js"]
