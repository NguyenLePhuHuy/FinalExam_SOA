FROM node:20-alpine
WORKDIR /app
ENV SERVICE_NAME=auth-service
COPY auth-service/package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY common ./common
COPY auth-service/src ./src
USER node
EXPOSE 3001
CMD ["node", "src/server.js"]
