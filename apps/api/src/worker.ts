import { connect, migrate } from "./database.js";
import { writeFile } from "node:fs/promises";
import { queues, schedule } from "./jobs.js";
import { setTimeout as delay } from "node:timers/promises";
const { DATABASE_URL, REDIS_URL } = process.env;
if (!DATABASE_URL || !REDIS_URL)
  throw Error("Configure DATABASE_URL and REDIS_URL");
const db = await connect(DATABASE_URL);
await migrate(db);
const jobs = queues(db, REDIS_URL);
let stopping = false,
  next = 0;
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => {
    stopping = true;
  });
try {
  while (!stopping) {
    try {
      if (Date.now() >= next) {
        await schedule(db);
        next = Date.now() + 60000;
      }
      await jobs.dispatch();
      if (process.env.WORKER_HEARTBEAT && jobs.worker.isRunning()) {
        await jobs.queue.getWaitingCount();
        await writeFile(process.env.WORKER_HEARTBEAT, String(Date.now()));
      }
    } catch {
      console.warn("Dispatch failed, retrying");
    }
    await delay(1000);
  }
} finally {
  await jobs.close();
  await db.close();
}
