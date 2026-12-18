import mongoose from "mongoose";
import { env } from "./env";

let connected = false;

export async function connectDB(): Promise<void> {
  if (connected) return;

  mongoose.set("strictQuery", true);

  try {
    await mongoose.connect(env.mongodbUri, { autoIndex: true });
    connected = true;
    console.log(`[db] MongoDB connected: ${mongoose.connection.name}`);
  } catch (error) {
    console.error("[db] MongoDB connection failed:", error);
    process.exit(1);
  }

  mongoose.connection.on("disconnected", () => {
    connected = false;
    console.warn("[db] MongoDB disconnected — retrying on next use");
  });
}

export function getDB() {
  return mongoose.connection;
}
