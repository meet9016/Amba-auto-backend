import express from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import { env } from "./config/env";
import { errorHandler } from "./middleware/errorHandler";
import authRoutes from "./routes/auth.routes";
import publicRoutes from "./routes/public.routes";
import customerRoutes from "./routes/customer.routes";
import dealerRoutes from "./routes/dealer.routes";
import adminRoutes from "./routes/admin.routes";

const app = express();

app.use(
  helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
  })
);
app.use(
  cors({
    origin: [
      env.customerUrl,
      env.adminUrl,
      "http://localhost:3000",
      "http://localhost:3001",
    ],
    credentials: true,
  })
);
app.use(morgan("dev"));
app.use(express.json({ limit: "4mb" }));
app.use(express.urlencoded({ extended: true }));

// Serve uploaded vehicle images, documents, and banners
app.use("/uploads", express.static(env.uploadDir));

app.get("/api/v1/health", (_req, res) => {
  res.json({
    success: true,
    service: "vehicle-marketplace-backend",
    timestamp: new Date().toISOString(),
  });
});

app.use("/api/v1/auth", authRoutes);
app.use("/api/v1/public", publicRoutes);
app.use("/api/v1/customer", customerRoutes);
app.use("/api/v1/dealer", dealerRoutes);
app.use("/api/v1/admin", adminRoutes);

app.use(errorHandler);

export default app;
