import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { Fault } from "./validation.js";
import { createTransport } from "nodemailer";
import { randomUUID } from "node:crypto";

export interface Integrations {
  transport?: "gmail" | "resend";
  webhookSecret?: string;
  send?: (email: string, key: string) => Promise<string>;
  store?: {
    put: (key: string, data: Buffer) => Promise<void>;
    get: (key: string) => Promise<Buffer>;
    remove: (key: string) => Promise<void>;
  };
}

export function resend(
  apiKey: string,
  from: string,
  url = "https://api.resend.com/emails",
) {
  z.email().parse(from);
  return async (to: string, key: string) => {
    for (let i = 0; i < 3; i++) {
      try {
        const response = await fetch(url, {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(3000),
          headers: {
            Authorization: "Bearer " + apiKey,
            "Idempotency-Key": key,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            from,
            to: [to],
            subject: "WorkSphere workspace invitation",
            text: "You have been invited to a WorkSphere workspace. Contact your workspace owner to arrange access.",
          }),
        });
        if (response.ok)
          return z.uuid().parse(((await response.json()) as { id: string }).id);
        if (response.status < 500 && response.status !== 429) break;
      } catch (e) {
        if (e instanceof z.ZodError) break;
      }
      if (i < 2) await delay(100 * 2 ** i);
    }
    throw new Fault(502, "Email provider unavailable");
  };
}

export function storage(client: S3Client, Bucket: string) {
  const run = async <T>(fn: (signal: AbortSignal) => Promise<T>) => {
    try {
      return await fn(AbortSignal.timeout(6000));
    } catch {
      throw new Fault(502, "Object storage unavailable");
    }
  };
  return {
    put: (Key: string, Body: Buffer) =>
      run(async (abortSignal) => {
        await client.send(
          new PutObjectCommand({
            Bucket,
            Key,
            Body,
            ContentType: "application/octet-stream",
          }),
          { abortSignal },
        );
      }),
    get: (Key: string) =>
      run(async (abortSignal) => {
        const { Body, ContentLength } = await client.send(
          new GetObjectCommand({ Bucket, Key }),
          { abortSignal },
        );
        if (!Body || !ContentLength || ContentLength > 1048576) throw Error();
        return Buffer.from(await Body.transformToByteArray());
      }),
    remove: (Key: string) =>
      run(async (abortSignal) => {
        await client.send(new DeleteObjectCommand({ Bucket, Key }), {
          abortSignal,
        });
      }),
  };
}
export function gmailTransport(env = process.env) {
  const user = z.email().parse(env.GMAIL_SMTP?.trim());
  const pass = env.GMAIL_APP_PASSWORD?.replace(/\s/g, "");
  if (!pass) throw new Error("Missing Gmail app password");
  return createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    connectionTimeout: 12000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
    auth: { user, pass },
    disableFileAccess: true,
    disableUrlAccess: true,
  });
}

export function configure(
  env = process.env,
  createMailer = gmailTransport,
): Integrations {
  const settings: Integrations = { webhookSecret: env.RESEND_WEBHOOK_SECRET };
  if (env.GMAIL_SMTP && env.GMAIL_APP_PASSWORD) {
    settings.transport = "gmail";
    settings.send = async (to) => {
      const id = randomUUID();
      const mailer = createMailer(env);
      try {
        const receipt = await mailer.sendMail({
          from: env.GMAIL_SMTP!.trim(),
          to: z.email().parse(to),
          messageId: `<${id}@worksphere.local>`,
          subject: "WorkSphere workspace invitation",
          text: "You have been invited to a WorkSphere workspace. Contact your workspace owner to arrange access.",
        });
        if (!receipt.accepted.length || receipt.rejected.length) throw Error();
        return id;
      } catch {
        throw new Fault(
          502,
          "Gmail acceptance unconfirmed. Check Sent before reissuing.",
        );
      } finally {
        mailer.close();
      }
    };
  }
  if (env.S3_BUCKET && env.AWS_REGION) {
    const endpoint = env.S3_ENDPOINT;
    if (
      endpoint &&
      !/^https:\/\//.test(endpoint) &&
      !/^http:\/\/127\.0\.0\.1:/.test(endpoint)
    )
      throw Error("Use HTTPS for object storage");
    settings.store = storage(
      new S3Client({
        region: env.AWS_REGION,
        endpoint,
        forcePathStyle: !!endpoint,
        maxAttempts: 3,
      }),
      env.S3_BUCKET,
    );
  }
  return settings;
}
