import { HeadBucketCommand, S3Client } from "@aws-sdk/client-s3";
import { createTransport } from "nodemailer";

async function verify(name: string, check: () => Promise<void>) {
  try {
    await check();
    console.log(name, "verified");
  } catch {
    console.error(name, "verification failed. Check credentials and connectivity.");
    process.exitCode = 1;
  }
}

await verify("Gmail SMTP authentication", async () => {
  const user = process.env.GMAIL_SMTP?.trim();
  const pass = process.env.GMAIL_APP_PASSWORD?.replace(/\s/g, "");
  if (!user || !pass) throw Error();
  const transport = createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    connectionTimeout: 12000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
    auth: { user, pass },
  });
  try {
    await transport.verify();
  } finally {
    transport.close();
  }
});

await verify("S3 bucket access", async () => {
  const { AWS_REGION: region, S3_BUCKET: Bucket } = process.env;
  if (!Bucket || !region) throw Error();
  const client = new S3Client({ region, maxAttempts: 2 });
  try {
    await client.send(new HeadBucketCommand({ Bucket }), {
      abortSignal: AbortSignal.timeout(15000),
    });
  } finally {
    client.destroy();
  }
});
