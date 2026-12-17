import mongoose from "mongoose";
import { env } from "./env";

async function dropLegacyNullableUniqueIndexes() {
  const db = mongoose.connection.db;
  if (!db) return;

  const drops: Array<{ collection: string; index: string }> = [
    { collection: "Auction", index: "Auction_previousAuctionId_key" },
    { collection: "VehicleHandover", index: "VehicleHandover_bookingId_key" },
    { collection: "VehicleHandover", index: "VehicleHandover_auctionId_key" },
  ];

  for (const { collection, index } of drops) {
    try {
      await db.collection(collection).dropIndex(index);
    } catch {
      // Index may not exist
    }
  }
}

export async function connectDb(): Promise<typeof mongoose> {
  if (mongoose.connection.readyState === 1) {
    return mongoose;
  }
  await mongoose.connect(env.databaseUrl);
  await dropLegacyNullableUniqueIndexes();
  return mongoose;
}

export async function disconnectDb(): Promise<void> {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}
