FROM node:24-alpine
WORKDIR /app
COPY . .
RUN npx openapi-typescript openapi.yaml -o src/api.d.ts
CMD ["node", "server.js"]
