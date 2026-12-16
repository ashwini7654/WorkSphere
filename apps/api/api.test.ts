import { it, expect, afterEach } from "vitest";
import request from "supertest";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { Repository } from "./src/repository.js";
import { app } from "./src/routes.js";
import { compatible, type Provider } from "./src/ai.js";
const tenant = randomUUID();
const dbs: Repository[] = [];
afterEach(() => {
  for (const db of dbs.splice(0)) db.db.close();
});
async function setup(provider?: Provider) {
  const repo = new Repository();
  dbs.push(repo);
  const api = request(
    app(
      repo,
      new Map([
        ["alpha", tenant],
        ["beta", randomUUID()],
      ]),
      provider,
    ),
  );
  function call(
    method: "get" | "post" | "patch" | "delete",
    path: string,
    body?: object,
    key = "alpha",
  ) {
    return api[method]("/api/v1/" + path)
      .set("Authorization", "Bearer " + key)
      .send(body);
  }
  async function add(kind: string, data: object) {
    return (await call("post", kind, data).expect(201)).body.data;
  }
  await add("organizations", { name: "Studio" });
  const team = await add("teams", { name: "Design" });
  const project = await add("projects", { name: "Website", teamId: team.id });
  const projectId = project.id;
  const milestone = await add("milestones", {
    name: "Launch",
    due: "2027-01-01",
    projectId,
  });
  const task = await add("tasks", {
    title: "Review copy",
    projectId,
    milestoneId: milestone.id,
  });
  return { repo, api, call, add, projectId, task };
}
it("supports linked records, filtering, updates, deletion and activity", async () => {
  const { call, add, task, projectId } = await setup();
  await add("invitations", { email: "member@example.org", role: "member" });
  const c = await add("comments", { taskId: task.id, body: "Looks good" });
  await call("delete", "tasks/" + task.id, { version: 1 }).expect(409);
  await call("delete", "comments/" + c.id, { version: 1 }).expect(200);
  await call("get", "comments/" + c.id).expect(404);
  const result = await call("patch", "tasks/" + task.id, {
    version: 1,
    done: true,
  }).expect(200);
  expect(result.body.data.version).toBe(2);
  await call("patch", "tasks/" + task.id, { version: 1, done: false }).expect(
    409,
  );
  expect(
    (await call("get", "tasks?projectId=" + projectId)).body.data[0].done,
  ).toBe(true);
  expect((await call("get", "activity?limit=1")).body.data).toEqual([
    expect.objectContaining({
      requestId: result.headers["x-request-id"],
      action: "updated",
    }),
  ]);
});
it("isolates reads, parent links and summary requests", async () => {
  const { api, call, projectId } = await setup();
  await api.get("/api/v1/tasks").expect(401);
  await call("post", "organizations", { name: "Other" }, "beta").expect(201);
  expect((await call("get", "tasks", undefined, "beta")).body.data).toEqual([]);
  await call("get", "projects/" + projectId, undefined, "beta").expect(404);
  await call("post", "tasks", { projectId, title: "Hidden" }, "beta").expect(
    404,
  );
  await call("post", "ai/project-summary", { projectId }, "beta").expect(404);
});
it("rejects bad inputs and keeps ordinary routes available without AI", async () => {
  const { call, projectId } = await setup();
  await call("post", "tasks", { title: " ", projectId }).expect(400);
  await call("post", "tasks", {
    title: "ok",
    projectId,
    tenant: "other",
  }).expect(400);
  await call("get", "tasks?limit=200").expect(400);
  await call("post", "ai/project-summary", { projectId }).expect(503);
  await call("get", "tasks").expect(200);
});
it("limits retries and suppresses upstream errors", async () => {
  let n = 0;
  const { call, projectId } = await setup({
    model: "test",
    async complete() {
      n++;
      throw Error("secret");
    },
  });
  const r = await call("post", "ai/project-summary", { projectId }).expect(502);
  expect(n).toBe(3);
  expect(r.text).not.toContain("secret");
});
it("rejects unstructured provider output", async () => {
  const { call, projectId } = await setup({
    model: "test",
    async complete() {
      return { summary: "OK", extra: true };
    },
  });
  await call("post", "ai/project-summary", { projectId }).expect(502);
});
it("sends scoped tasks over HTTP and logs metadata only", async () => {
  let payload = "";
  const server = createServer(async (req, res) => {
    for await (const chunk of req) payload += chunk;
    res.end(
      JSON.stringify({
        choices: [
          {
            message: { content: JSON.stringify({ summary: "Pending review" }) },
          },
        ],
      }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const addr = server.address();
    if (!addr || typeof addr === "string") throw Error();
    const { repo, call, projectId, task } = await setup(
      compatible("http://127.0.0.1:" + addr.port + "/v1", "fixture"),
    );
    const r = await call("post", "ai/project-summary", { projectId }).expect(
      200,
    );
    expect(r.body.data.sources).toEqual([task.id]);
    expect(payload).toContain("Review copy");
    expect(payload).not.toContain(tenant);
    const logs = repo.rows(tenant, "ai_requests");
    expect(logs[0].outcome).toBe("success");
    expect(JSON.stringify(logs)).not.toContain("Review copy");
  } finally {
    server.close();
  }
});
