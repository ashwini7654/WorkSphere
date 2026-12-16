import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
const stage = process.argv[2] ?? "local";
if (!["local", "staging", "production"].includes(stage))
  throw Error("Expected local, staging or production");
const path = ".env." + stage;
const template = readFileSync(
  new URL(stage + ".example", import.meta.url),
  "utf8",
);
writeFileSync(
  path,
  template.replaceAll("GENERATE_SECRET", () => randomBytes(32).toString("hex")),
  { flag: "wx", mode: 0o600 },
);
console.log("Created", path);
