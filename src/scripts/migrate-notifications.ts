import mongoose from "mongoose";
import { connectDB, disconnectDB } from "../config/db";
import { migrateLegacyNotifications } from "../services/notification-migration.service";

async function main() {
  const apply = process.argv.includes("--apply");
  const dropLegacy = process.argv.includes("--drop-legacy");
  const backendUpdated = process.argv.includes("--backend-updated");

  if (!(await connectDB())) throw new Error("Could not connect to MongoDB.");
  const db = mongoose.connection.db;
  if (!db) throw new Error("MongoDB connection has no active database.");

  console.log(`[notification-migration] database=${mongoose.connection.name}`);
  await migrateLegacyNotifications(db, { apply, dropLegacy, backendUpdated });
}

main()
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "Unexpected error.";
    console.error("[notification-migration] failed:", message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectDB();
  });

