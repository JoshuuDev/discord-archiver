FROM node:24-alpine

# Prisma needs these on Alpine (musl)
RUN apk add --no-cache openssl libc6-compat

WORKDIR /app

# Install deps first for better caching
COPY bot/package.json bot/package-lock.json* ./
RUN npm install

# Copy schema under /app so Prisma finds package.json when walking up from the schema.
# (Putting schema at /shared makes the inferred project root /, which breaks generate)
COPY shared/prisma ./prisma
COPY bot .

# Generate AFTER copying sources so a host node_modules (if ever copied) cannot
# shadow the client, and so tsc sees the latest schema models.
RUN npx prisma generate --schema=./prisma/schema.prisma \
  && npm run build

CMD ["npm", "start"]
