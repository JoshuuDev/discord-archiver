FROM node:22-alpine

# Prisma needs these on Alpine (musl)
RUN apk add --no-cache openssl libc6-compat

WORKDIR /app

# Install deps first for better caching
COPY bot/package.json bot/package-lock.json* ./
RUN npm install

# Copy schema under /app so Prisma finds package.json when walking up from the schema.
# (Putting schema at /shared makes the inferred project root /, which breaks generate)
COPY shared/prisma ./prisma
RUN npx prisma generate --schema=./prisma/schema.prisma

COPY bot .

RUN npm run build

CMD ["npm", "start"]
