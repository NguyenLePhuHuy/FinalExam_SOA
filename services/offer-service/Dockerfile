FROM node:20-alpine
RUN apk add --no-cache chromium nss freetype harfbuzz ca-certificates ttf-freefont font-noto
ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium-browser \
    PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true \
    SERVICE_NAME=offer-service
WORKDIR /app
COPY offer-service/package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY common ./common
COPY offer-service/src ./src
USER node
EXPOSE 3005
CMD ["node", "src/server.js"]
