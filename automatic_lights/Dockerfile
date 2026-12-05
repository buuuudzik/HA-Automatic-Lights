FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY core ./core
COPY cards ./cards
COPY web/duration-picker.js ./web/duration-picker.js
COPY web/translations.js web/diagnostic-text.js ./web/
RUN npm run build

FROM node:24-alpine
WORKDIR /app
COPY config.yaml ./
COPY --from=build /app/core.mjs ./
COPY --from=build /app/node_modules/yaml ./node_modules/yaml
COPY *.mjs ./
COPY web ./web
COPY --from=build /app/web/cards ./web/cards
COPY examples ./examples
COPY custom_components ./custom_components
CMD ["node", "server.mjs"]
