import { integrations, webhook } from "./integrations.js";
import type { Integrations } from "./providers.js";
import { tools } from "./tools.js";
import { realtime } from "./live.js";
import { followups } from "./followups.js";
import { insights } from "./insights.js";
import { exportActivity } from "./export.js";
import { authentication, permission, limiter } from "./auth.js";
import { search } from "./search.js";
import { z } from "zod";
import express, { type RequestHandler } from "express";
import { identify, errors } from "./middleware.js";
import { collection, item, summary } from "./controllers.js";
import { Service } from "./service.js";
import { Fault, kinds } from "./validation.js";
import { Repository } from "./repository.js";
import type { Provider } from "./ai.js";
export function app(
  repo: Repository,
  key: Uint8Array,
  provider?: Provider,
  config: Integrations = {},
) {
  const api = express(),
    router = express.Router();
  api.disable("x-powered-by");
  api.use(identify);
  api.get("/health", (_, res) => {
    res.json({ status: "ok" });
  });
  api.get("/ready", async (_, res) => {
    await repo.db.query("SELECT 1");
    res.json({ status: "ready" });
  });
  const auth = authentication(repo.db, key);
  api.post(
    "/api/v1/webhooks/resend",
    express.raw({ type: "application/json", limit: "64kb", inflate: false }),
    webhook(repo.db, config),
  );
  api.use("/api/v1", express.json({ limit: "16kb" }));
  api.use("/api/v1/auth", auth.router);
  api.use("/api/v1", auth.authorize, router);
  router.get("/exports/activity", exportActivity(repo.db, repo.enabled));
  router.post("/auth/logout", async (_, res) => {
    await repo.db.query("UPDATE sessions SET revoked_at=now() WHERE id=$1", [
      res.locals.session,
    ]);
    res.sendStatus(204);
  });
  router.get("/auth/me", (_, res) => {
    const { user, tenant, role } = res.locals;
    res.json({ data: { user, tenant, role } });
  });
  router.use("/ai", limiter(20), (_, res, next) => {
    if (process.env.DISABLE_AI === "true") throw new Fault(503, "AI disabled");
    next();
  });

  router.use(integrations(repo.db, config));
  router.post("/ai/mcp", tools(repo));
  router.use(realtime(repo.db));
  router.use("/ai/followups", followups(repo));
  function bind(handler: ReturnType<typeof collection>): RequestHandler {
    return async (req, res, next) => {
      await handler(
        new Service(
          new Repository(repo.db, res.locals.user, repo.enabled),
          res.locals.tenant,
          res.locals.requestId,
        ),
        req,
        res,
        next,
      );
    };
  }
  router.post("/memberships", permission("memberships"), async (req, res) => {
    const { userId, role } = z
      .strictObject({
        userId: z.uuid(),
        role: z.enum(["manager", "member", "auditor"]),
      })
      .parse(req.body);
    await repo.db.query(
      "INSERT INTO memberships(tenant,user_id,role) VALUES($1,$2,$3)",
      [res.locals.tenant, userId, role],
    );
    res.status(201).json({ data: { userId, role } });
  });
  router.delete(
    "/memberships/:id",
    permission("memberships"),
    async (req, res) => {
      const args = [res.locals.tenant, z.uuid().parse(req.params.id)];
      await repo.db.transaction(async (tx) => {
        const updated = await tx.query(
          "UPDATE memberships SET revoked_at=now() WHERE tenant=$1 AND user_id=$2 AND role<>'owner' AND revoked_at IS NULL RETURNING user_id",
          args,
        );
        if (!updated.rows.length)
          throw new Fault(404, "Membership unavailable");
        await tx.query(
          "UPDATE sessions SET revoked_at=now() WHERE tenant=$1 AND user_id=$2",
          args,
        );
      });
      res.sendStatus(204);
    },
  );
  for (const kind of kinds) {
    router.use("/" + kind, permission(kind));
    const handle = bind(item(kind));
    router
      .route("/" + kind)
      .get(bind(collection(kind)))
      .post(handle);
    const route = router
      .route("/" + kind + "/:id")
      .get(handle)
      .patch(handle);
    if (kind !== "organizations") route.delete(handle);
  }
  router.get("/activity", bind(collection("activity")));
  router.post(
    "/analytics",
    limiter(20),
    permission("analytics"),
    bind(insights(false)),
  );
  router.post(
    "/ai/recommendations",
    permission("summary"),
    bind(insights(true)),
  );
  router.post(
    "/ai/project-summary",
    permission("summary"),
    bind(summary(provider)),
  );
  router.post(
    "/ai/search",
    bind(async (s, req, res) => {
      if (!repo.enabled) throw new Fault(503, "Search disabled");
      const { projectId, text } = z
        .strictObject({
          projectId: z.uuid(),
          text: z.string().trim().min(1).max(256),
        })
        .parse(req.body);
      await s.require("projects", projectId);
      res.json({
        data: await search(repo.db, s.tenant, s.repo.user, text, projectId),
      });
    }),
  );
  router.post(
    "/ai/approve",
    permission("approve"),
    bind(async (s, req, res) => {
      const { proposalId } = z
        .strictObject({ proposalId: z.uuid(), confirm: z.literal(true) })
        .parse(req.body);
      res.json({ data: await s.approve(proposalId) });
    }),
  );
  api.use(() => {
    throw new Fault(404, "Route unavailable");
  });
  api.use(errors);
  return api;
}
