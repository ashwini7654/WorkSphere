import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { Fault } from "./validation.js";

export interface Integrations {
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
export function configure(env = process.env): Integrations {
  const settings: Integrations = { webhookSecret: env.RESEND_WEBHOOK_SECRET };
  if (env.RESEND_API_KEY && env.MAIL_FROM)
    settings.send = resend(env.RESEND_API_KEY, env.MAIL_FROM);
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
