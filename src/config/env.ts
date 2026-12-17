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
