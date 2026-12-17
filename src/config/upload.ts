import fs from "fs";
import path from "path";
import multer from "multer";
import crypto from "crypto";
import { env } from "./env";

const ensureDirs = () => {
  const dirs = [
    env.uploadDir,
    path.join(env.uploadDir, "vehicles"),
    path.join(env.uploadDir, "documents"),
    path.join(env.uploadDir, "banners"),
  ];
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
};

ensureDirs();

const storage = multer.diskStorage({
  destination: (req, _file, cb) => {
    const folder = req.query.folder === "documents"
      ? "documents"
      : req.query.folder === "banners"
      ? "banners"
      : "vehicles";
    cb(null, path.join(env.uploadDir, folder));
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase().replace(/[^a-z0-9.]/g, "");
    const unique = `${Date.now()}-${crypto.randomBytes(6).toString("hex")}${ext}`;
    cb(null, unique);
  },
});

const allowedMime = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/avif",
  "application/pdf",
]);

export const upload = multer({
  storage,
  limits: {
    fileSize: 10 * 1024 * 1024, // 10 MB
  },
  fileFilter: (_req, file, cb) => {
    if (allowedMime.has(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error("Unsupported file type. Allowed: JPEG, PNG, WEBP, AVIF, PDF."));
    }
  },
});
