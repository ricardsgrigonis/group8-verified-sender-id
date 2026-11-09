import { Module } from "@nestjs/common";
import { CredentialsService } from "./credentials.service.js";
import { HealthController, SmsController } from "./sms.controller.js";
import { SmsService } from "./sms.service.js";
import { SnapshotService } from "./snapshot.service.js";

@Module({
  imports: [],
  controllers: [HealthController, SmsController],
  providers: [CredentialsService, SnapshotService, SmsService],
})
export class AppModule {}
