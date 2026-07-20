FROM node:22-alpine

WORKDIR /app

COPY web/package.json web/package-lock.json* ./
RUN npm install

COPY shared /shared
RUN npx prisma generate --schema=/shared/prisma/schema.prisma

COPY web .

EXPOSE 3000
CMD ["npm", "run", "dev"]
