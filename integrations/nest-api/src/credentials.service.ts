import { Injectable, OnModuleInit } from "@nestjs/common";
import { readFile } from "node:fs/promises";
import {
  validateCredentialConfig,
  type TrustedCredentials,
} from "../../../packages/sms-gateway-core/src/gateway.mjs";

/**
 * Digest-only academic tokens are read at startup; raw secrets are NEVER
 * mounted or logged in the Nest container. The same separately authenticated
 * aggregator/client principal mapping is reused from the verified gateway.
 */
@Injectable()
export class CredentialsService implements OnModuleInit {
  private loaded: TrustedCredentials | undefined;

  async onModuleInit(): Promise<void> {
    const filename = process.env.SMS_AUTH_CONFIG_FILE ?? "/fixture/credentials.json";
    const raw = await readFile(filename, "utf8");
    this.loaded = validateCredentialConfig(JSON.parse(raw) as unknown);
  }

  get credentials(): TrustedCredentials {
    if (!this.loaded) throw new Error("SMS credentials have not been loaded");
    return this.loaded;
  }
}
