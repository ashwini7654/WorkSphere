import {
  randomBytes,
  randomUUID,
  scrypt,
  timingSafeEqual,
  createHash,
} from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { Router, type RequestHandler } from "express";
import { z } from "zod";
import type { Database, Query } from "./database.js";
import { Fault } from "./validation.js";
import { Repository } from "./repository.js";

const credentials = z.strictObject({
  email: z.email().max(254).toLowerCase(),
  password: z.string().min(12).max(128),
});
const digest = (token: string) =>
  createHash("sha256").update(token).digest("hex");
function derive(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) =>
    scrypt(
      password,
      salt,
      64,
      { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 },
      (err, key) => (err ? reject(err) : resolve(key)),
    ),
  );
}
const unauthorized = () =>
  new Fault(401, "Invalid credentials or expired session");
export function limiter(max: number): RequestHandler {
  const buckets = new Map<string, { count: number; until: number }>();
  return (req, res, next) => {
    const now = Date.now(),
      key = res.locals.user ?? req.ip;
    for (const [id, b] of buckets) if (b.until <= now) buckets.delete(id);
    const bucket = buckets.get(key) ?? { count: 0, until: now + 60000 };
    buckets.set(key, bucket);
    if (++bucket.count > max) throw new Fault(429, "Try again later");
    next();
  };
}
export function authentication(db: Database, key: Uint8Array) {
  if (key.length < 32) throw Error("Set a strong JWT_SECRET");
  const router = Router();
  const issuer = "worksphere",
    audience = "worksphere-api";
  async function issue(tx: Query, id: string, generation: number) {
    const refreshToken = randomBytes(32).toString("hex");
    await tx.query(
      "INSERT INTO refresh_tokens(digest,session_id) VALUES($1,$2)",
      [digest(refreshToken), id],
    );
    const accessToken = await new SignJWT({ generation })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuer(issuer)
      .setAudience(audience)
      .setSubject(id)
      .setIssuedAt()
      .setExpirationTime("10m")
      .sign(key);
    return { accessToken, refreshToken, expiresIn: 600 };
  }
  router.use(["/login", "/register", "/refresh"], limiter(12));
  router.post("/register", async (req, res) => {
    const { email, password, name } = credentials
      .extend({ name: z.string().trim().min(1).max(120) })
      .parse(req.body);
    const salt = randomBytes(16).toString("hex"),
      hash = salt + ":" + (await derive(password, salt)).toString("hex");
    const user = randomUUID(),
      tenant = randomUUID();
    await db.transaction(async (tx) => {
      await tx.query(
        "INSERT INTO users(id,email,password_hash) VALUES($1,$2,$3)",
        [user, email, hash],
      );
      await new Repository(db, user, true, tx).save(
        tenant,
        "organizations",
        { id: tenant, version: 1, name },
        res.locals.requestId,
      );
    });
    res.status(201).json({ data: { tenant, user } });
  });
  router.post("/login", async (req, res) => {
    const { email, password, tenant } = credentials
      .extend({ tenant: z.uuid() })
      .parse(req.body);
    const account = (
      await db.query(
        "SELECT u.id,password_hash FROM users u JOIN memberships m ON m.user_id=u.id WHERE email=$1 AND tenant=$2 AND revoked_at IS NULL",
        [email, tenant],
      )
    ).rows[0];
    const [salt, hash] = account?.password_hash?.split(":") ?? [
      "unknown",
      "00".repeat(64),
    ];
    const derived = await derive(password, salt);
    if (
      !timingSafeEqual(derived, Buffer.from(hash, "hex")) ||
      !account?.password_hash
    )
      throw unauthorized();
    const data = await db.transaction(async (tx) => {
      const id = randomUUID();
      await tx.query(
        "INSERT INTO sessions(id,tenant,user_id) VALUES($1,$2,$3)",
        [id, tenant, account.id],
      );
      return issue(tx, id, 0);
    });
    res.json({ data });
  });
  router.post("/refresh", async (req, res) => {
    const { refreshToken } = z
      .strictObject({ refreshToken: z.string().regex(/^[a-f0-9]{64}$/) })
      .parse(req.body);
    const data = await db.transaction(async (tx) => {
      const d = digest(refreshToken);
      const row = (
        await tx.query(
          "SELECT s.id,s.generation FROM sessions s JOIN refresh_tokens r ON r.session_id=s.id JOIN memberships m USING(tenant,user_id) WHERE digest=$1 AND s.revoked_at IS NULL AND m.revoked_at IS NULL AND expires_at>now() FOR UPDATE OF s",
          [d],
        )
      ).rows[0];
      if (!row) return null;
      if (
        !(
          await tx.query(
            "UPDATE refresh_tokens SET used_at=now() WHERE digest=$1 AND used_at IS NULL RETURNING digest",
            [d],
          )
        ).rows.length
      ) {
        await tx.query("UPDATE sessions SET revoked_at=now() WHERE id=$1", [
          row.id,
        ]);
        return null;
      }
      await tx.query(
        "UPDATE sessions SET generation=generation+1 WHERE id=$1",
        [row.id],
      );
      return issue(tx, row.id, row.generation + 1);
    });
    if (!data) throw unauthorized();
    res.json({ data });
  });
  const authorize: RequestHandler = async (req, res, next) => {
    const token = /^Bearer (\S+)$/.exec(req.headers.authorization ?? "")?.[1];
    if (!token) throw unauthorized();
    const verified = await jwtVerify(token, key, {
      algorithms: ["HS256"],
      issuer,
      audience,
      requiredClaims: ["exp", "sub"],
    }).catch(() => null);
    if (!verified) throw unauthorized();
    const { sub, generation } = verified.payload;
    const identity = (
      await db.query(
        'SELECT s.tenant,s.user_id AS "user",m.role FROM sessions s JOIN memberships m USING(tenant,user_id) WHERE s.id=$1 AND generation=$2 AND expires_at>now() AND s.revoked_at IS NULL AND m.revoked_at IS NULL',
        [sub, generation],
      )
    ).rows[0];
    if (!identity) throw unauthorized();
    Object.assign(res.locals, identity, { session: sub, generation, expires:Number(verified.payload.exp)*1000 });
    next();
  };
  return { router, authorize };
}
export function permission(resource: string): RequestHandler {
  return (req, res, next) => {
    const role = res.locals.role;
    if (
      role === "member" &&
      resource === "tasks" &&
      req.body &&
      Object.hasOwn(req.body, "assigneeId")
    )
      throw new Fault(403, "Insufficient permissions");
    const read = ["GET", "HEAD"].includes(req.method);
    if (
      role === "owner" ||
      (role === "manager" &&
        !["organizations", "invitations", "memberships"].includes(resource)) ||
      (read && resource !== "invitations") ||
      resource === "search" ||
      (role === "member" &&
        ((resource === "comments" && req.method === "POST") ||
          (resource === "tasks" && req.method === "PATCH")))
    )
      return next();
    throw new Fault(403, "Insufficient permissions");
  };
}
