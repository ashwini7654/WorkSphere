import { configure } from "./providers.js";
import { retrievalEnabled } from "./search.js";
import { connect, migrate } from "./database.js";
import { app } from "./routes.js";
import { Repository } from "./repository.js";
import { compatible } from "./ai.js";

const env = process.env;
const key = Buffer.from(env.JWT_SECRET ?? "");
if (!env.DATABASE_URL) throw Error("Set DATABASE_URL");
const db = await connect(env.DATABASE_URL);
await migrate(db);
const repo = new Repository(db, "", retrievalEnabled);
function providerForEnvironment() {
  if (env.DISABLE_AI === "true") return;
  const mode = env.AI_PROVIDER ?? (env.AI_BASE_URL ? "compatible" : "off");
  if (mode === "off") return;
  if (mode === "mock")
    return {
      model: "deterministic-v1",
      async complete(tasks: object[]) {
        const completed = tasks.filter(
          (t) => "done" in t && t.done === true,
        ).length;
        return {
          summary: `Demo: ${completed} of ${tasks.length} visible tasks completed.`,
        };
      },
    };
  if (mode === "compatible" && env.AI_BASE_URL && env.AI_MODEL)
    return compatible(env.AI_BASE_URL, env.AI_MODEL, env.AI_KEY);
  console.warn("Summary provider unavailable. Check AI configuration.");
}
const provider = providerForEnvironment();
const host = env.API_BIND ?? "127.0.0.1";
const server = app(repo, key, provider, configure()).listen(4000, host, () =>
  console.log(`API listening at http://${host}:4000`),
);
for (const event of ["SIGINT", "SIGTERM"])
  process.once(event, () => server.close(() => repo.db.close()));
