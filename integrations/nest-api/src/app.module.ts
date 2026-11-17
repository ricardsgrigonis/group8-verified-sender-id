import { Module } from "@nestjs/common";
import { ApplicationChain } from "./application-chain.js";
import { ApplicationController } from "./application.controller.js";
import { ApplicationIdentity } from "./application-identity.js";
import { ApplicationService } from "./application.service.js";
import { CredentialsService } from "./credentials.service.js";
import { HealthController, SmsController } from "./sms.controller.js";
import { SmsService } from "./sms.service.js";
import { SnapshotService } from "./snapshot.service.js";

@Module({
  imports: [],
  controllers: [HealthController, SmsController, ApplicationController],
  providers: [CredentialsService, SnapshotService, SmsService, ApplicationIdentity, ApplicationService, ApplicationChain],
})
export class AppModule {}
