import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { PrismaService } from "./prisma.service";
import { EmergencyController } from "./modules/emergency/emergency.controller";
import { EmergencyService } from "./modules/emergency/emergency.service";
import { OperationsController } from "./modules/dispatch/operations.controller";
import { OperationsService } from "./modules/dispatch/operations.service";
import { HospitalsController } from "./modules/hospitals/hospitals.controller";
import { AuthController } from "./modules/auth/auth.controller";
import { AuthService } from "./modules/auth/auth.service";
import { JwtGuard } from "./modules/auth/jwt.guard";
import { HealthController } from "./health.controller";
import { EventsGateway } from "./modules/dispatch/events.gateway";
import { EscalationService } from "./modules/dispatch/escalation.service";
import { UsersController } from "./modules/auth/users.controller";
import { AmbulancesController } from "./modules/dispatch/ambulances.controller";
import { AuditController } from "./modules/auth/audit.controller";

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, envFilePath: ".env" }),
  ],
  controllers: [
    HealthController,
    AuthController,
    EmergencyController,
    OperationsController,
    HospitalsController,
    UsersController,
    AmbulancesController,
    AuditController,
  ],
  providers: [
    PrismaService,
    EmergencyService,
    OperationsService,
    AuthService,
    JwtGuard,
    EventsGateway,
    EscalationService,
  ],
})
export class AppModule {}

