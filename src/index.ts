import { createApp } from "./app";
import { connectDB } from "./config/db";
import { env } from "./config/env";

async function main() {
  await connectDB();

  const app = createApp();

  const server = app.listen(env.port, () => {
    console.log(`[api] PixelMart server listening on http://localhost:${env.port}`);
    console.log(`[api] Allowed client origins: ${env.clientOrigins.join(", ")}`);
  });

  const shutdown = (signal: string) => {
    console.log(`\n[api] ${signal} received — shutting down gracefully`);
    server.close(() => process.exit(0));
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

main().catch((error) => {
  console.error("[api] Fatal startup error:", error);
  process.exit(1);
});
