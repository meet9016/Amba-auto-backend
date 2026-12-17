import dotenv from "dotenv";
import path from "path";

dotenv.config();

export const env = {
  port: Number(process.env.PORT || 5000),
  nodeEnv: process.env.NODE_ENV || "development",
  databaseUrl: process.env.DATABASE_URL || "",
  jwtSecret: process.env.JWT_SECRET || "autovault-dev-secret-key",
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || "7d",
  customerUrl: process.env.CUSTOMER_URL || "http://localhost:3000",
  adminUrl: process.env.ADMIN_URL || "http://localhost:3001",
  uploadDir: path.resolve(process.cwd(), process.env.UPLOAD_DIR || "uploads"),
};

const configuredOrigins = new Set(
  [
    env.customerUrl,
    env.adminUrl,
    "http://localhost:3000",
    "http://localhost:3001",
    "http://127.0.0.1:3000",
    "http://127.0.0.1:3001",
  ].filter(Boolean)
);

const privateNetworkOriginRegex =
  /^https?:\/\/(localhost|127\.0\.0\.1|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})(:\d+)?$/;

/** Validates request origins against configured URLs and private LAN hosts in development. */
export function isAllowedOrigin(origin?: string): boolean {
  if (!origin) return true;
  if (configuredOrigins.has(origin)) return true;
  if (env.nodeEnv !== "production" && privateNetworkOriginRegex.test(origin)) {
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
  callback(new Error(`Origin ${origin} not allowed by CORS`));
}
