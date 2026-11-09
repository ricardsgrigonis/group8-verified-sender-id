import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { AppModule } from "./app.module.js";

async function bootstrap(): Promise<void> {
  const port = Number(process.env.SMS_API_PORT ?? "3000");
  const freshness = Number(process.env.MAX_SNAPSHOT_AGE_SECONDS ?? "60");
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535 ||
      !Number.isSafeInteger(freshness) || freshness < 1 || freshness > 3600) {
    throw new Error("Invalid trusted SMS gateway port or snapshot freshness");
  }

  const app = await NestFactory.create<NestExpressApplication>(
    AppModule,
    { bodyParser: false },
  );
  app.disable("x-powered-by");
  app.useBodyParser("json", { limit: "4kb", strict: true });
  app.enableShutdownHooks();
  await app.listen(port, "0.0.0.0");
  console.log(`[nest-sms] academic, pooled, local-only gateway on port ${port}`);
}

bootstrap().catch((error: unknown) => {
  console.error("[nest-sms] startup failed:",
    error instanceof Error ? error.message : "Unknown error");
  process.exitCode = 1;
});
