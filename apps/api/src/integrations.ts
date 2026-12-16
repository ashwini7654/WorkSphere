import { createHash, randomUUID } from "node:crypto";
import express, { type RequestHandler } from "express";
import { Webhook } from "svix";
import { z } from "zod";
import { Fault } from "./validation.js";
import { limiter } from "./auth.js";
import type { Integrations } from "./providers.js";
import type { Database, Query } from "./database.js";

const digest = (data: Buffer) =>
  createHash("sha256").update(data).digest("hex");
const uid = z.uuid().toLowerCase();
const manager: RequestHandler = (_, res, next) => {
  if (!["owner", "manager"].includes(res.locals.role))
    throw new Fault(403, "Insufficient permissions");
  next();
};
async function audit(
  tx: Query,
  locals: Record<string, string>,
  kind: string,
  id: string,
  action: string,
  version = 1,
) {
  await tx.query(
    'INSERT INTO activity(tenant,actor,"requestId",kind,"recordId",version,action) VALUES($1,$2,$3,$4,$5,$6,$7)',
    [locals.tenant, locals.user, locals.requestId, kind, id, version, action],
  );
}

export function webhook(db: Database, config: Integrations): RequestHandler {
  return async (req, res) => {
    if (!config.webhookSecret) throw new Fault(503, "Webhook disabled");
    const id = req.get("svix-id") ?? "";
    let verified: unknown;
    try {
      if (!Buffer.isBuffer(req.body) || !id || id.length > 128) throw Error();
      new Webhook(config.webhookSecret).verify(req.body, {
        "svix-id": id,
        "svix-signature": req.get("svix-signature") ?? "",
        "svix-timestamp": req.get("svix-timestamp") ?? "",
      });
    } catch {
      throw new Fault(401, "Invalid signature");
    }
    try {
      verified = JSON.parse(req.body.toString("utf8"));
    } catch {
      throw new Fault(400, "Invalid webhook body");
    }
    const event = z
      .object({
        type: z.enum(["email.delivered", "email.bounced", "email.failed"]),
        created_at: z.iso.datetime({ offset: true }),
        data: z.object({ email_id: z.uuid() }),
      })
      .parse(verified);
    const { rows } = await db.query(
      `INSERT INTO mail_events(event_id,provider_id,kind,occurred)
 SELECT $1,provider_id,$3,$4 FROM invitation_mail WHERE provider_id=$2 AND transport='resend'
 ON CONFLICT(event_id) DO NOTHING RETURNING event_id`,
      [id, event.data.email_id, event.type, event.created_at],
    );
    if (
      !rows.length &&
      !(await db.query("SELECT 1 FROM mail_events WHERE event_id=$1", [id]))
        .rows.length
    )
      throw new Fault(503, "Delivery pending correlation");
    res.sendStatus(204);
  };
}

export function integrations(db: Database, config: Integrations) {
  const router = express.Router();
  const mail = "/invitations/:id/email";
  router.use(mail, (_, res, next) => {
    if (res.locals.role !== "owner")
      throw new Fault(403, "Insufficient permissions");
    next();
  });
  router.post(mail, limiter(10), async (req, res) => {
    const { tenant, user } = res.locals;
    const id = uid.parse(req.params.id);
    const { version } = z
      .strictObject({
        version: z.number().int().positive(),
        confirm: z.literal(true),
      })
      .parse(req.body);
    const send = config.send;
    if (!send) throw new Fault(503, "Email disabled");
    const args = [tenant, id, version];
    // SMTP has no idempotency key. Only the request that reserves this version may send.
    const transport = config.transport ?? "resend";
    const reserved = await db.query(
      `INSERT INTO invitation_mail(tenant,invitation,version,actor,transport)
 SELECT tenant,id,version,$4,$5 FROM invitations WHERE tenant=$1 AND id=$2 AND version=$3 ON CONFLICT DO NOTHING RETURNING invitation`,
      [...args, user, transport],
    );
    await db.transaction(async (tx) => {
      const item = (
        await tx.query(
          `SELECT i.email,m.provider_id,m.transport,m.created<now()-interval '23 hours' AS expired
 FROM invitation_mail m JOIN invitations i ON i.tenant=m.tenant AND i.id=m.invitation AND i.version=m.version
 WHERE m.tenant=$1 AND m.invitation=$2 AND m.version=$3 FOR UPDATE`,
          args,
        )
      ).rows[0];
      if (!item) throw new Fault(409, "Invitation unavailable or changed");
      if (item.provider_id) return;
      if (
        item.transport !== transport ||
        (transport === "gmail" && !reserved.rows.length)
      )
        throw new Fault(
          409,
          "Delivery already attempted. Check provider before reissuing.",
        );
      if (item.expired)
        throw new Fault(409, "Check provider status before reissuing");
      const providerId = z.uuid().parse(await send(item.email, args.join("/")));
      await tx.query(
        "UPDATE invitation_mail SET provider_id=$4 WHERE tenant=$1 AND invitation=$2 AND version=$3",
        [...args, providerId],
      );
      await audit(tx, res.locals, "invitation_mail", id, "created", version);
    });
    res.json({ data: { id, version, status: "accepted" } });
  });
  router.get(mail, async (req, res) => {
    const { rows } = await db.query(
      `SELECT m.version,m.transport,coalesce(e.kind,CASE WHEN m.provider_id IS NOT NULL THEN 'accepted' WHEN m.transport='gmail' THEN 'unconfirmed' ELSE 'pending' END) AS status
 FROM invitation_mail m LEFT JOIN mail_events e ON e.provider_id=m.provider_id
 WHERE tenant=$1 AND invitation=$2 ORDER BY m.version DESC,e.occurred DESC LIMIT 1`,
      [res.locals.tenant, uid.parse(req.params.id)],
    );
    if (!rows.length) throw new Fault(404, "No delivery");
    res.json({ data: rows[0] });
  });

  const path = "/tasks/:task/attachments/:id";
  router.put(
    path,
    manager,
    limiter(20),
    express.raw({
      type: "application/octet-stream",
      limit: "1mb",
      inflate: false,
    }),
    async (req, res) => {
      const store = config.store;
      if (!store) throw new Fault(503, "Storage disabled");
      if (!Buffer.isBuffer(req.body) || !req.body.length)
        throw new Fault(400, "Expected binary content");
      const id = uid.parse(req.params.id),
        task = uid.parse(req.params.task),
        tenant = res.locals.tenant;
      const hash = digest(req.body);
      await db.query(
        `INSERT INTO attachments(tenant,id,task_id,object_key,digest)
 SELECT tenant,$2,id,$4,$5 FROM tasks WHERE tenant=$1 AND id=$3 ON CONFLICT DO NOTHING`,
        [tenant, id, task, tenant + "/" + task + "/" + randomUUID(), hash],
      );
      await db.transaction(async (tx) => {
        const row = (
          await tx.query(
            "SELECT * FROM attachments WHERE tenant=$1 AND id=$2 AND task_id=$3 FOR UPDATE",
            [tenant, id, task],
          )
        ).rows[0];
        if (!row) throw new Fault(404, "Task unavailable");
        if (row.digest !== hash)
          throw new Fault(409, "Attachment ID already used");
        if (row.ready) return;
        await store.put(row.object_key, req.body);
        await tx.query(
          "UPDATE attachments SET ready=true WHERE tenant=$1 AND id=$2",
          [tenant, id],
        );
        await audit(tx, res.locals, "attachments", id, "created");
      });
      res.json({ data: { id, task, sha256: hash } });
    },
  );
  router.get(path, async (req, res) => {
    const row = (
      await db.query(
        "SELECT * FROM attachments WHERE tenant=$1 AND id=$2 AND task_id=$3 AND ready",
        [
          res.locals.tenant,
          uid.parse(req.params.id),
          uid.parse(req.params.task),
        ],
      )
    ).rows[0];
    if (!row) throw new Fault(404, "Attachment unavailable");
    if (!config.store) throw new Fault(503, "Storage disabled");
    const data = await config.store.get(row.object_key);
    if (digest(data) !== row.digest)
      throw new Fault(502, "Attachment integrity error");
    res
      .set("X-Content-Type-Options", "nosniff")
      .attachment("attachment.bin")
      .send(data);
  });
  router.delete(path, manager, async (req, res) => {
    const store = config.store;
    if (!store) throw new Fault(503, "Storage disabled");
    const id = uid.parse(req.params.id);
    await db.transaction(async (tx) => {
      const row = (
        await tx.query(
          "DELETE FROM attachments WHERE tenant=$1 AND id=$2 AND task_id=$3 RETURNING object_key",
          [res.locals.tenant, id, uid.parse(req.params.task)],
        )
      ).rows[0];
      if (row) {
        await store.remove(row.object_key);
        await audit(tx, res.locals, "attachments", id, "deleted");
      }
    });
    res.sendStatus(204);
  });
  return router;
}
