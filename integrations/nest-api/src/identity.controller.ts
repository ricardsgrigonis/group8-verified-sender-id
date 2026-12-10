import { Controller, Get, Header, Headers } from "@nestjs/common";
import { identifyPrincipal } from "../../../packages/sms-gateway-core/src/gateway.mjs";
import { ApplicationIdentity } from "./application-identity.js";
import { CredentialsService } from "./credentials.service.js";

/**
 * Who a review token belongs to. The web interface asks this when a token is
 * pasted into an actor's row, so a valid token of another actor with the same
 * role (applicant B's token in applicant A's row) is refused. It tells the
 * caller only about the token they already hold.
 */
@Controller("session")
export class SessionController {
  constructor(private readonly identity: ApplicationIdentity) {}

  @Get()
  @Header("Cache-Control", "private, no-store")
  session(@Headers("authorization") auth: string | undefined) {
    const principal = this.identity.authenticate(auth);
    return { id: principal.id, role: principal.role, organisation: principal.organisation ?? null };
  }
}

/**
 * Which SMS participant presented keys belong to: the aggregator for the
 * Authorization key and the client account for the X-Client-Authorization
 * key, each null when not recognised. The web interface uses it to refuse
 * aggregator A's and B's keys in each other's rows. No database read, no
 * operator snapshot and no SMS decision; it uses the same credential matching
 * as the SMS check.
 */
@Controller("v1/sms-identity")
export class SmsIdentityController {
  constructor(private readonly credentials: CredentialsService) {}

  @Get()
  @Header("Cache-Control", "private, no-store")
  @Header("X-Content-Type-Options", "nosniff")
  identify(
    @Headers("authorization") aggregator: string | undefined,
    @Headers("x-client-authorization") client: string | undefined,
  ) {
    const { aggregators, clients } = this.credentials.credentials;
    return {
      aggregator: identifyPrincipal(aggregator, aggregators),
      client: identifyPrincipal(client, clients),
    };
  }
}
