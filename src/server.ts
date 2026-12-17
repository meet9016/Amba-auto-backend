import http from "http";
import app from "./app";
import { env } from "./config/env";
import { connectDb, disconnectDb } from "./config/db";
import { initSocketServer } from "./services/socket";
import { startAuctionScheduler, stopAuctionScheduler } from "./services/auctionScheduler";

async function bootstrap() {
  await connectDb();
  const server = http.createServer(app);
  initSocketServer(server);
  startAuctionScheduler();

  server.listen(env.port, () => {
    console.log(`Backend API & Socket.IO server running on http://localhost:${env.port}`);
  });

  const shutdown = async () => {
    stopAuctionScheduler();
    await disconnectDb();
    server.close(() => process.exit(0));
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

bootstrap().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
