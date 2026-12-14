import { createApiServer } from "./server.ts";
import { db } from "../lib/db.ts";
import { randomUUID } from "node:crypto";
import { logFailure } from "../lib/api-response.ts";
import { runDueBlogSchedules } from "../features/blog-posts/service.ts";

const port = Number(process.env.API_PORT ?? 4000);
if (!Number.isInteger(port) || port < 0 || port > 65535)
  throw new Error("Invalid API_PORT");
const server = createApiServer();
let scheduling = false;
const tick = async () => {
  if (scheduling) return;
  scheduling = true;
  try {
    await runDueBlogSchedules();
  } catch (error) {
    await logFailure(error, randomUUID(), 500, { path: "blog-scheduler" });
    console.error(
      JSON.stringify({
        service: "thefinch-api",
        event: "blog_schedule_check_failed",
      }),
    );
  } finally {
    scheduling = false;
  }
};
const scheduler = setInterval(() => void tick(), 15000);
scheduler.unref();
server.on("error", () => {
  console.error("TheFinch API could not start.");
  process.exitCode = 1;
});
server.listen(port, process.env.API_HOST ?? "127.0.0.1", () => {
  const address = server.address();
  console.log(
    JSON.stringify({
      service: "thefinch-api",
      event: "listening",
      port: typeof address === "object" ? address?.port : port,
    }),
  );
  void tick();
});
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, () => {
    clearInterval(scheduler);
    server.close(() => {
      void db
        .$disconnect()
        .then(() => process.exit(0))
        .catch(() => process.exit(1));
    });
    server.closeIdleConnections();
  });
