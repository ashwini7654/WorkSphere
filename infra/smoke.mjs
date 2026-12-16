import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

const stage = process.argv[2] ?? "local";
assert.ok(["local", "staging", "production"].includes(stage));
const compose = (...args) =>
  execFileSync("docker", ["compose", "--env-file", ".env." + stage, ...args], {
    encoding: "utf8",
  }).trim();
const config = JSON.parse(compose("config", "--format", "json"));
const services = ["api", "web", "analytics", "worker", "postgres", "redis"];
const running = compose("ps", "--status", "running", "--services").split(/\s+/);
for (const name of services) {
  assert.ok(running.includes(name), name + " missing");
  const service = config.services[name];
  assert.ok(service.mem_limit && service.cpus && service.healthcheck);
  const privateService = !["api", "web"].includes(name);
  if (privateService) assert.equal(service.ports, undefined);
  assert.notEqual(
    compose("exec", "-T", name, "id", "-u"),
    "0",
    name + " running as root",
  );
  const status = execFileSync(
    "docker",
    ["inspect", "-f", "{{.State.Health.Status}}", compose("ps", "-q", name)],
    { encoding: "utf8" },
  );
  assert.equal(status.trim(), "healthy", name);
}
console.log(
  "Six healthy non-root services, private backend ports and resource limits verified",
);
function address(name) {
  const port = config.services[name].ports[0];
  assert.equal(port.host_ip, "127.0.0.1");
  return "http://127.0.0.1:" + port.published;
}
assert.match(await (await fetch(address("web"))).text(), /WorkSphere/);
const base = address("api") + "/api/v1/";
let token;
async function call(path, body, status = 200) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = "Bearer " + token;
  const response = await fetch(base + path, {
    method: body ? "POST" : "GET",
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
  assert.equal(response.status, status, path + " returned " + response.status);
  if (status < 300) return (await response.json()).data;
}
await call("tasks", undefined, 401);
const login = { email: randomUUID() + "@example.org", password: randomUUID() };
const { tenant, user } = await call(
  "auth/register",
  { ...login, name: "Compose fixture" },
  201,
);
token = (await call("auth/login", { ...login, tenant })).accessToken;
await call("tasks", { title: " " }, 400);
const projectId = (await call("projects", { name: "Release" }, 201)).id;
const task = await call(
  "tasks",
  { projectId, title: "Review delivery", assigneeId: user },
  201,
);
const report = await call("analytics", { projectId });
assert.equal(report.open_workload[user], 1);
const ai = config.services.api.environment;
const input = { projectId, text: "Review" };
if (ai.DISABLE_AI === "true") {
  await call("ai/project-summary", { projectId }, 503);
  assert.equal((await call("tasks")).length, 1);
  console.log("AI disabled, core tasks and analytics available");
} else {
  assert.equal(
    ai.AI_PROVIDER,
    "mock",
    "Use the deterministic demo configuration",
  );
  const summary = await call("ai/project-summary", { projectId });
  assert.deepEqual(summary.sources, [task.id]);
  assert.match(summary.summary, /Demo: 0 of 1/);
  assert.equal((await call("ai/recommendations", input)).source.task, task.id);
  const run = await call("ai/followups", { ...input, requestId: randomUUID() });
  const path = "ai/followups/" + run.id;
  await call(path, { action: "approve" }, 409);
  const plan = await call(path, { action: "plan" });
  assert.equal(plan.task, task.id);
  assert.equal(plan.recipient, user);
  await call(path, { action: "approve" });
  await call(path, { action: "approve" });
  console.log("Mock summary, retrieval, recommendation and approval verified");
}
for (let i = 0; i < 40; i++) {
  const notices = await call("notifications");
  if (
    (await call("project-counts"))[0]?.total === 1 &&
    notices.length >= 2 &&
    (ai.DISABLE_AI === "true" ||
      notices.some((item) => item.kind === "followup"))
  )
    break;
  await delay(500);
}
assert.equal((await call("project-counts"))[0]?.total, 1);
const notices = await call("notifications");
assert.equal(notices.filter((n) => n.kind === "notification").length, 2);
assert.equal(
  notices.filter((n) => n.kind === "followup").length,
  ai.DISABLE_AI === "true" ? 0 : 1,
);
console.log(
  "Worker counts and exactly-once inbox effects verified for " + stage,
);
