import { Module } from "@nestjs/common";
import { AggregatorController } from "./aggregator.controller.js";
import { AggregatorService } from "./aggregator.service.js";
import { ApplicationChain } from "./application-chain.js";
import { ApplicationController } from "./application.controller.js";
import { ApplicationIdentity } from "./application-identity.js";
import { ApplicationService } from "./application.service.js";
import { CredentialsService } from "./credentials.service.js";
import { SessionController, SmsIdentityController } from "./identity.controller.js";
import { HealthController, SmsController } from "./sms.controller.js";
import { SmsService } from "./sms.service.js";
import { SnapshotService } from "./snapshot.service.js";

@Module({
  imports: [],
  controllers: [
    HealthController, SmsController, SmsIdentityController, ApplicationController, SessionController, AggregatorController,
  ],
  providers: [
    CredentialsService, SnapshotService, SmsService, ApplicationIdentity, ApplicationService, ApplicationChain,
    AggregatorService,
  ],
})
export class AppModule {}
