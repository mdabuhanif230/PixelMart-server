import { createApp } from "./app";
import { connectDB, disconnectDB, getDB } from "./config/db";
import { env } from "./config/env";

async function main() {
  const dbConnected = await connectDB();
  console.log(
    dbConnected
      ? `[startup] MongoDB status: connected (${getDB().name})`
      : "[startup] MongoDB status: disconnected; retrying in the background"
  );

  const app = createApp();

  const server = app.listen(env.port, () => {
    console.log(`[api] PixelMart API running at http://localhost:${env.port} (port ${env.port})`);
    console.log(`[api] Allowed client origins: ${env.clientOrigins.join(", ")}`);
  });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\n[api] ${signal} received — shutting down gracefully`);
    server.close(() => {
      void disconnectDB()
        .then(() => process.exit(0))
        .catch((error: unknown) => {
          console.error("[api] Error while closing MongoDB:", error);
          process.exit(1);
        });
    });
    server.closeAllConnections();
  };

  server.on("error", (error: NodeJS.ErrnoException) => {
    console.error(`[api] Failed to start on port ${env.port}: ${error.message}`);
    process.exit(1);
  });

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error("[api] Fatal startup error:", message);
  process.exit(1);
});
