import dotenv from "dotenv";
import path from "path";
import type { CorsOptions } from "cors";

dotenv.config();

function normalizeOrigin(origin: string): string {
  return origin.trim().replace(/\/+$/, "");
}

function parseOrigins(raw?: string): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map(normalizeOrigin)
    .filter(Boolean);
}

export const env = {
  port: Number(process.env.PORT || 5000),
  nodeEnv: process.env.NODE_ENV || "development",
  databaseUrl: process.env.DATABASE_URL || "",
  jwtSecret: process.env.JWT_SECRET || "autovault-dev-secret-key",
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || "7d",
  customerUrl: process.env.CUSTOMER_URL || "http://localhost:3000",
  adminUrl: process.env.ADMIN_URL || "http://localhost:3001",
  corsOrigins: process.env.CORS_ORIGINS || "",
  uploadDir: path.resolve(process.cwd(), process.env.UPLOAD_DIR || "uploads"),
};

if (env.nodeEnv === "production" && !process.env.JWT_SECRET) {
  console.warn(
    "[Security] JWT_SECRET is not set in production environment. Configure JWT_SECRET immediately."
  );
}

const configuredOrigins = new Set<string>([
  ...parseOrigins(env.customerUrl),
  ...parseOrigins(env.adminUrl),
  ...parseOrigins(env.corsOrigins),
  "https://amba-auto.vercel.app",
  "https://amba-auto-admin-panel.vercel.app",
  "http://localhost:3000",
  "http://localhost:3001",
  "http://127.0.0.1:3000",
  "http://127.0.0.1:3001",
]);

const privateNetworkOriginRegex =
  /^https?:\/\/(localhost|127\.0\.0\.1|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})(:\d+)?$/;

/** Validates request origins against configured URLs and private LAN hosts in development. */
export function isAllowedOrigin(origin?: string): boolean {
  if (!origin) return true;
  const normalized = normalizeOrigin(origin);
  if (configuredOrigins.has(normalized)) return true;
  if (env.nodeEnv !== "production" && privateNetworkOriginRegex.test(normalized)) {
    return true;
  }
  return false;
}

/** Shared CORS origin callback for Express and Socket.IO. */
export function corsOriginCallback(
  origin: string | undefined,
  callback: (err: Error | null, allow?: boolean) => void
): void {
  if (isAllowedOrigin(origin)) {
    callback(null, true);
    return;
  }
  callback(null, false);
}

export const corsOptions: CorsOptions = {
  origin: corsOriginCallback,
  credentials: true,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
  optionsSuccessStatus: 204,
};
