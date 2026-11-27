FROM node:22-alpine
WORKDIR /app
COPY asset-verse-server/package*.json ./
RUN npm ci --omit=dev
COPY asset-verse-server/index.js ./
COPY asset-verse-server/config.js ./config.js
COPY asset-verse-server/routes ./routes
COPY asset-verse-server/middleware ./middleware
COPY asset-verse-server/services ./services
COPY asset-verse-server/database ./database
ENV NODE_ENV=production
EXPOSE 3000
CMD ["npm", "start"]
