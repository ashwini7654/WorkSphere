import { HeadBucketCommand, S3Client } from "@aws-sdk/client-s3";
import { gmailTransport } from "./providers.js";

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
  const transport = gmailTransport();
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
