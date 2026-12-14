import { defineConfig } from "prisma/config";

// Prisma 7 reads the database URL from here, not from schema.prisma. The
// schema path is still passed with --schema (Dockerfile, CI). A plain
// process.env read (not env()) so `prisma generate` works in the Docker
// build, where DATABASE_URL is not set.
export default defineConfig({
  datasource: { url: process.env.DATABASE_URL ?? "" },
});
