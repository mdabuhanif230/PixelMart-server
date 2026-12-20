import { afterAll } from "vitest";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";

/**
 * Every test run gets a fresh in-memory MongoDB. Env vars are set at module
 * load (not in a hook) because src/config/env.ts reads them on import.
 * CI downloads the mongod binary; locally set MONGOMS_SYSTEM_BINARY to reuse
 * an already-installed binary.
 */
const mongod = await MongoMemoryServer.create({
  binary: process.env.MONGOMS_SYSTEM_BINARY
    ? { systemBinary: process.env.MONGOMS_SYSTEM_BINARY }
    : undefined,
});

process.env.NODE_ENV = "test";
process.env.MONGODB_URI = mongod.getUri("pixelmart_test");
process.env.BETTER_AUTH_SECRET = "test-secret-at-least-32-characters-long";
process.env.GEMINI_API_KEY = ""; // chatbot tests exercise the graceful fallback
process.env.STRIPE_SECRET_KEY = ""; // order math tests must not call Stripe
process.env.JWT_EXPIRES_IN = "1h";

const { connectDB } = await import("../src/config/db");
await connectDB();

afterAll(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});
