import { connect, migrate } from "./database.js";
import { app } from "./routes.js";
import { Repository } from "./repository.js";
import { compatible } from "./ai.js";
import { z } from "zod";
const env = process.env;
const key = env.API_TOKEN;
if (!key || key.length < 32 || /\s/.test(key))
  throw Error("Set a random API_TOKEN of at least 32 characters");
if (!env.DATABASE_URL) throw Error("Set DATABASE_URL");
const db = await connect(env.DATABASE_URL);
await migrate(db);
const repo = new Repository(
  db,
  z.uuid().parse(env.USER_ID ?? "00000000-0000-4000-8000-000000000002"),
  env.DISABLE_SEARCH !== "true",
);
const provider =
  env.AI_BASE_URL && env.AI_MODEL
    ? compatible(env.AI_BASE_URL, env.AI_MODEL, env.AI_KEY)
    : undefined;
const server = app(
  repo,
  new Map([
    [key, z.uuid().parse(env.ORG_ID ?? "00000000-0000-4000-8000-000000000001")],
  ]),
  provider,
).listen(4000, "127.0.0.1", () =>
  console.log("API listening at http://127.0.0.1:4000"),
);
for (const event of ["SIGINT", "SIGTERM"])
  process.once(event, () => server.close(() => repo.db.close()));
