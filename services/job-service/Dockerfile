FROM node:20-alpine
WORKDIR /app
ENV SERVICE_NAME=job-service
COPY job-service/package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY common ./common
COPY job-service/src ./src
USER node
EXPOSE 3002
CMD ["node", "src/server.js"]
