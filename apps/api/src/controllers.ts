import type { RequestHandler } from "express";
import { z } from "zod";
import { list, type Kind } from "./validation.js";
import type { Service } from "./service.js";
import { report, type Provider } from "./ai.js";
type Handler = (s: Service, ...args: Parameters<RequestHandler>) => unknown;
export function collection(kind: Kind | "activity"): Handler {
  return async (s, req, res) => {
    const page = list.parse(req.query);
    const rows = await s.repo.rows(s.tenant, kind, page);
    res.json({ data: rows, ...page });
  };
}
export function item(kind: Kind): Handler {
  return async (s, req, res) => {
    const id =
      req.params.id === undefined ? undefined : z.uuid().parse(req.params.id);
    if (req.method === "GET" || req.method === "HEAD")
      return res.json({ data: await s.require(kind, id!) });
    const row = await s.write(kind, req.body, id, req.method === "DELETE");
    res.status(id ? 200 : 201).json({ data: row });
  };
}
export function summary(provider?: Provider): Handler {
  return async (s, req, res) => {
    res.json({ data: await report(s, req.body, provider) });
  };
}
