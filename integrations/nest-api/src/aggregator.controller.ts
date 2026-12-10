import { BadRequestException, Body, Controller, Get, Header, Headers, Param, Post } from "@nestjs/common";
import { AggregatorService } from "./aggregator.service.js";
import { ApplicationIdentity } from "./application-identity.js";

function object(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new BadRequestException("Expected a JSON object");
  return body as Record<string, unknown>;
}

/** Verifier-only: which SMS companies (aggregators) may send with an active name. */
@Controller()
export class AggregatorController {
  constructor(private readonly identity: ApplicationIdentity, private readonly aggregators: AggregatorService) {}

  @Get("aggregators")
  @Header("Cache-Control", "private, no-store")
  list(@Headers("authorization") auth: string | undefined) {
    this.identity.authenticate(auth, "reviewer");
    return this.aggregators.list();
  }

  @Get("applications/:id/aggregators")
  @Header("Cache-Control", "private, no-store")
  states(@Headers("authorization") auth: string | undefined, @Param("id") id: string) {
    this.identity.authenticate(auth, "reviewer");
    return this.aggregators.states(id);
  }

  @Post("applications/:id/aggregators/:aggregatorId")
  change(
    @Headers("authorization") auth: string | undefined,
    @Param("id") id: string,
    @Param("aggregatorId") aggregatorId: string,
    @Body() body: unknown,
  ) {
    const actor = this.identity.authenticate(auth, "reviewer");
    return this.aggregators.change(id, aggregatorId, object(body), actor);
  }
}
