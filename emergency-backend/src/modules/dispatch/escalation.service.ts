import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from "@nestjs/common";
import { PrismaService } from "../../prisma.service";
import { EventsGateway } from "./events.gateway";

@Injectable()
export class EscalationService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private readonly logger = new Logger(EscalationService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventsGateway,
  ) {}
  onModuleInit() {
    this.timer = setInterval(() => void this.processPending().catch((error) => this.logger.error("Escalation polling failed", error)), 15000);
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }
  private async processPending() {
    await this.expireCrewAssignments();
    await this.escalatePending();
  }
  private async expireCrewAssignments() {
    const pending = await this.prisma.emergencyCase.findMany({
      where: { status: "ASSIGNED", dispatchResponseDueAt: { lte: new Date() } },
      include: { ambulance: true },
    });
    for (const c of pending) {
      const changed = await this.prisma.$transaction(async (tx) => {
        const updated = await tx.emergencyCase.updateMany({
          where: { id: c.id, status: "ASSIGNED", dispatchResponseDueAt: { lte: new Date() } },
          data: { status: "TRIAGED", ambulanceId: null, dispatchResponseDueAt: null },
        });
        if (!updated.count) return false;
        if (c.ambulanceId)
          await tx.ambulance.updateMany({ where: { id: c.ambulanceId, status: "ASSIGNED" }, data: { status: "AVAILABLE" } });
        await tx.notificationDelivery.updateMany({
          where: { caseId: c.id, type: "CREW_ASSIGNMENT", status: "SENT" },
          data: { status: "FAILED", failedAt: new Date(), failureReason: "Crew did not acknowledge before the response deadline" },
        });
        await tx.caseEvent.create({ data: { caseId: c.id, actorId: c.ownerId, type: "DISPATCH_RESPONSE_TIMEOUT", description: "Crew did not respond before the deadline; case returned to dispatch for reassignment." } });
        await tx.auditRecord.create({ data: { actorId: c.ownerId, action: "DISPATCH_RESPONSE_TIMEOUT", entityType: "EmergencyCase", entityId: c.id } });
        return true;
      });
      if (changed) await this.events.publishCaseChanged(c.id, "DISPATCH_RESPONSE_TIMEOUT");
    }
  }
  private async escalatePending() {
    const timeout = Number(process.env.ESCALATION_TIMEOUT_SECONDS ?? 90);
    const cutoff = new Date(Date.now() - timeout * 1000);
    const pending = await this.prisma.preAlert.findMany({
      where: {
        acknowledgedAt: null,
        escalationCount: 0,
        sentAt: { lte: cutoff },
      },
      include: { emergencyCase: true },
    });
    for (const alert of pending) {
      const owner = await this.prisma.user.findFirst({
        where: {
          role: "DUTY_COORDINATOR",
          active: true,
          ...(alert.emergencyCase.hospitalId
            ? { hospitalId: alert.emergencyCase.hospitalId }
            : {}),
        },
      });
      if (!owner) {
        this.logger.error(
          "An unacknowledged pre-alert has no configured escalation owner",
        );
        continue;
      }
      const changed = await this.prisma.$transaction(async (tx) => {
        const update = await tx.preAlert.updateMany({
          where: { id: alert.id, acknowledgedAt: null, escalationCount: 0 },
          data: {
            escalationCount: 1,
            escalationOwnerId: owner.id,
            escalatedAt: new Date(),
          },
        });
        if (update.count !== 1) return false;
        await tx.caseEvent.create({
          data: {
            caseId: alert.caseId,
            actorId: owner.id,
            type: "PRE_ALERT_ESCALATED",
            description: `Unacknowledged pre-alert escalated to ${owner.displayName}.`,
          },
        });
        await tx.auditRecord.create({
          data: {
            actorId: owner.id,
            action: "PRE_ALERT_ESCALATED",
            entityType: "EmergencyCase",
            entityId: alert.caseId,
          },
        });
        await tx.notificationDelivery.updateMany({
          where: { caseId: alert.caseId, type: "HOSPITAL_PRE_ALERT", status: "SENT" },
          data: { status: "FAILED", failedAt: new Date(), failureReason: "Hospital acknowledgement deadline elapsed; escalated to duty coordinator" },
        });
        await tx.notificationDelivery.create({
          data: { caseId: alert.caseId, ownerId: owner.id, type: "PRE_ALERT_ESCALATION", status: "SENT" },
        });
        return true;
      });
      if (changed)
        await this.events.publishCaseChanged(
          alert.caseId,
          "PRE_ALERT_ESCALATED",
        );
    }
  }
}
