FROM node:22-alpine

WORKDIR /app

# Install deps first for better caching
COPY bot/package.json bot/package-lock.json* ./
RUN npm install

# Shared schema
COPY shared /shared
RUN npx prisma generate --schema=/shared/prisma/schema.prisma

COPY bot .

CMD ["npm", "run", "dev"]
