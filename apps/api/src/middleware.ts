import type { RequestHandler, ErrorRequestHandler } from "express";
import { randomUUID } from "node:crypto";
import { ZodError } from "zod";
import { Fault } from "./validation.js";
export const identify: RequestHandler = (_, res, next) => {
  res.locals.requestId = randomUUID();
  res.set({
    "X-Request-ID": res.locals.requestId,
    "Cache-Control": "no-store",
  });
  next();
};
export function authorize(keys: Map<string, string>): RequestHandler {
  return (req, res, next) => {
    const token = /^Bearer (\S+)$/.exec(req.headers.authorization ?? "")?.[1];
    const tenant = token && keys.get(token);
    if (!tenant) throw new Fault(401, "Authentication required");
    res.locals.tenant = tenant;
    next();
  };
}
export const errors: ErrorRequestHandler = (err, req, res, next) => {
  const fault = ["23505", "23503"].includes(err.code)
    ? new Fault(409, "Database constraint conflict")
    : err instanceof Fault
      ? err
      : err instanceof ZodError || err.status === 400
        ? new Fault(400, "Invalid request")
        : err.status === 413
          ? new Fault(413, "Payload too large")
          : new Fault(500, "Internal error");
  res
    .status(fault.status)
    .json({ error: fault.message, requestId: res.locals.requestId });
};
