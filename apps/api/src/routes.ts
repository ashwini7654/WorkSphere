import express, { type RequestHandler } from "express";
import { identify, authorize, errors } from "./middleware.js";
import { collection, item, summary } from "./controllers.js";
import { Service } from "./service.js";
import { Fault, kinds } from "./validation.js";
import type { Repository } from "./repository.js";
import type { Provider } from "./ai.js";
export function app(
  repo: Repository,
  keys: Map<string, string>,
  provider?: Provider,
) {
  const api = express(),
    router = express.Router();
  api.disable("x-powered-by");
  api.use(identify);
  api.get("/health", (_, res) => {
    res.json({ status: "ok" });
  });
  api.get("/ready", (_, res) => {
    repo.db.prepare("SELECT 1").get();
    res.json({ status: "ready" });
  });
  api.use("/api/v1", authorize(keys), express.json({ limit: "16kb" }), router);
  function bind(handler: ReturnType<typeof collection>): RequestHandler {
    return async (req, res, next) => {
      await handler(
        new Service(repo, res.locals.tenant, res.locals.requestId),
        req,
        res,
        next,
      );
    };
  }
  for (const kind of kinds) {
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
  router.post("/ai/project-summary", bind(summary(provider)));
  api.use(() => {
    throw new Fault(404, "Route unavailable");
  });
  api.use(errors);
  return api;
}
