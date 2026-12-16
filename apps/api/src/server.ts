import { configure } from "./providers.js";
import { connect, migrate } from "./database.js";
import { app } from "./routes.js";
import { Repository } from "./repository.js";
import { compatible } from "./ai.js";

const env = process.env;
const key = Buffer.from(env.JWT_SECRET ?? "");
if (!env.DATABASE_URL) throw Error("Set DATABASE_URL");
const db = await connect(env.DATABASE_URL);
await migrate(db);
const repo = new Repository(db, "", env.DISABLE_SEARCH !== "true");
const provider =
  env.DISABLE_AI !== "true" && env.AI_BASE_URL && env.AI_MODEL
    ? compatible(env.AI_BASE_URL, env.AI_MODEL, env.AI_KEY)
    : undefined;
const server = app(repo, key, provider, configure()).listen(
  4000,
  "127.0.0.1",
  () => console.log("API listening at http://127.0.0.1:4000"),
);
for (const event of ["SIGINT", "SIGTERM"])
  process.once(event, () => server.close(() => repo.db.close()));
