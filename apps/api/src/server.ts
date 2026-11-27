import { app } from "./app";
import { config } from "./config";
import { db } from "./db";
import { closeNotificationQueue } from "./notifications";
import { closeEventPublisher } from "./realtime";

const server = app.listen(config.PORT, () => {
  console.log(JSON.stringify({ level: "info", message: "api_started", port: config.PORT }));
});

async function shutdown(signal: string) {
  console.log(JSON.stringify({ level: "info", message: "shutdown_started", signal }));
  server.close(async (error) => {
    if (error) {
      console.error(JSON.stringify({ level: "error", message: "http_shutdown_failed", error: error.message }));
      process.exitCode = 1;
    }
    const cleanup = await Promise.allSettled([
      closeNotificationQueue(),
      closeEventPublisher(),
      db.$disconnect(),
    ]);
    const failed = cleanup.some((result) => result.status === "rejected");
    if (failed) {
      console.error(JSON.stringify({ level: "error", message: "shutdown_cleanup_incomplete" }));
      process.exitCode = 1;
    }
    process.exit();
  });
}

process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));