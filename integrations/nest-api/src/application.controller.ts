import { BadRequestException, Body, Controller, Get, Header, Headers, Param, Post, Query } from "@nestjs/common";
import { ApplicationIdentity } from "./application-identity.js";
import { parseListQuery } from "./application-list.js";
import { ApplicationService } from "./application.service.js";

function object(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new BadRequestException("Expected a JSON object");
  return body as Record<string, unknown>;
}

@Controller("applications")
export class ApplicationController {
  constructor(private readonly identity: ApplicationIdentity, private readonly applications: ApplicationService) {}

  @Post()
  submit(@Headers("authorization") auth: string | undefined, @Body() body: unknown) {
    const actor = this.identity.authenticate(auth, "applicant");
    return this.applications.submit(object(body), actor);
  }

  @Get()
  @Header("Cache-Control", "private, no-store")
  list(@Headers("authorization") auth: string | undefined, @Query() query: Record<string, unknown>) {
    const principal = this.identity.authenticate(auth);
    return this.applications.list(principal, parseListQuery(query));
  }

  @Get(":id")
  @Header("Cache-Control", "private, no-store")
  get(@Headers("authorization") auth: string | undefined, @Param("id") id: string, @Query("after") after?: unknown) {
    const principal = this.identity.authenticate(auth);
    return this.applications.get(id, principal, after);
  }

  @Post(":id/verification")
  verify(@Headers("authorization") auth: string | undefined, @Param("id") id: string, @Body() body: unknown) {
    const actor = this.identity.authenticate(auth, "reviewer");
    return this.applications.verify(id, object(body), actor);
  }

  @Post(":id/decision")
  decide(@Headers("authorization") auth: string | undefined, @Param("id") id: string, @Body() body: unknown) {
    const actor = this.identity.authenticate(auth, "reviewer");
    return this.applications.decide(id, object(body), actor);
  }

  @Post(":id/appeal")
  appeal(@Headers("authorization") auth: string | undefined, @Param("id") id: string, @Body() body: unknown) {
    const actor = this.identity.authenticate(auth, "applicant");
    return this.applications.appeal(id, object(body), actor);
  }

  @Post(":id/registration")
  register(@Headers("authorization") auth: string | undefined, @Param("id") id: string) {
    return this.applications.register(id, this.identity.authenticate(auth, "reviewer"));
  }
}
