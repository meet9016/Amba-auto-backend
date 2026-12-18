import express from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import { env, corsOptions, isAllowedOrigin } from "./config/env";
import { errorHandler } from "./middleware/errorHandler";
import authRoutes from "./routes/auth.routes";
import publicRoutes from "./routes/public.routes";
import customerRoutes from "./routes/customer.routes";
import dealerRoutes from "./routes/dealer.routes";
import adminRoutes from "./routes/admin.routes";

const app = express();
app.set("trust proxy", 1);

app.use(
  helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
  })
);
app.use((req, res, next) => {
  if (
    env.nodeEnv !== "production" &&
    req.headers["access-control-request-private-network"] === "true" &&
    isAllowedOrigin(req.headers.origin)
  ) {
    res.setHeader("Access-Control-Allow-Private-Network", "true");
  }
  next();
});
app.use(cors(corsOptions));
app.options("*", cors(corsOptions));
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
