FROM node:24-alpine

# Prisma needs these on Alpine (musl)
RUN apk add --no-cache openssl libc6-compat

WORKDIR /app

COPY web/package.json web/package-lock.json* ./
RUN npm install

# Copy schema under /app so Prisma finds package.json when walking up from the schema.
# (Putting schema at /shared makes the inferred project root /, which breaks generate)
COPY shared/prisma ./prisma
COPY web .

# Generate AFTER copying sources so a host node_modules (if ever copied) cannot
# shadow the client, and so the build sees the latest schema models.
RUN npx prisma generate --schema=./prisma/schema.prisma \
  && npm run build

EXPOSE 3000
CMD ["npm", "start"]
