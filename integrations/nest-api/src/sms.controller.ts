import {
  Body, Controller, Get, Headers, HttpCode, Param, Post, Res,
} from "@nestjs/common";
import { maxSnapshotAgeSeconds, SmsService } from "./sms.service.js";
import { isOperatorId, SnapshotService } from "./snapshot.service.js";

type HttpResponse = {
  status: (status: number) => unknown;
  setHeader: (name: string, value: string) => unknown;
};

/**
 * NestJS HTTP transport ONLY. The same independently verified principals
 * and SenderRegistry policy live in the pre-existing gateway.mjs adapter.
 */
@Controller("v1/operators")
export class SmsController {
  constructor(private readonly sms: SmsService, private readonly snapshots: SnapshotService) {}

  /**
   * Read-only view of one operator's local registry copy for the M3 interface:
   * chain-derived rows and freshness only, never client grants.
   */
  @Get(":operator/snapshot")
  async snapshot(
    @Param("operator") operatorId: string,
    @Res({ passthrough: true }) response: HttpResponse,
  ): Promise<unknown> {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    if (!isOperatorId(operatorId)) {
      response.status(404);
      return { error: "UNKNOWN_OPERATOR" };
    }
    return this.snapshots.publicSnapshot(operatorId, maxSnapshotAgeSeconds(), Math.floor(Date.now() / 1000));
  }

  @Post(":operator/sms-check")
  @HttpCode(200)
  async check(
    @Param("operator") operatorId: string,
    @Body() body: unknown,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Headers("content-type") contentType: string | undefined,
    @Res({ passthrough: true }) response: HttpResponse,
  ): Promise<unknown> {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    if (!/^application\/json(?:\s*;|$)/i.test(contentType ?? "")) {
      response.status(415);
      return { error: "Expected application/json" };
    }
    const decision = await this.sms.check(operatorId, body, headers);
    response.status(decision.httpStatus);
    return decision.body;
  }
}

@Controller()
export class HealthController {
  constructor(private readonly snapshots: SnapshotService) {}

  @Get("healthz")
  health(): { status: string; service: string } {
    return { status: "ok", service: "academic-sms-gateway" };
  }

  @Get("readyz")
  async ready(@Res({ passthrough: true }) response: HttpResponse):
    Promise<{ status: string }> {
    try {
      await this.snapshots.ready();
      return { status: "ready" };
    } catch {
      response.status(503);
      return { status: "unavailable" };
    }
  }
}
