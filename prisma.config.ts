import "dotenv/config";
import { defineConfig } from "prisma/config";

const databaseUrl = process.env.DATABASE_URL?.trim();
if (!process.env.DIRECT_URL?.trim() && databaseUrl) {
  process.env.DIRECT_URL = databaseUrl;
}

export default defineConfig({ schema: "apps/api/prisma/schema.prisma" });
