import { PrismaClient } from "../generated/prisma/client.ts";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";

const globalDb = globalThis as typeof globalThis & { prisma?: PrismaClient };
function createClient() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  const url = new URL(process.env.DATABASE_URL);
  return new PrismaClient({
    adapter: new PrismaMariaDb({
      host: url.hostname,
      port: Number(url.port || 3306),
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
      database: url.pathname.slice(1),
      connectionLimit: 5,
      allowPublicKeyRetrieval: ["127.0.0.1", "localhost"].includes(
        url.hostname,
      ),
      ...(url.searchParams.get("ssl") === "true"
        ? { ssl: { rejectUnauthorized: true } }
        : {}),
    }),
  });
}
export const db = globalDb.prisma ?? createClient();
if (process.env.NODE_ENV !== "production") globalDb.prisma = db;
