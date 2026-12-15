import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { PrismaService } from "../../prisma.service";
import { ForbiddenException } from "@nestjs/common";
import { EventsGateway } from "../dispatch/events.gateway";

@Injectable()
export class EmergencyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventsGateway,
  ) {}
  async create(input: any, headerKey?: string) {
    const key = headerKey || input.idempotencyKey;
    if (!key) throw new BadRequestException("Idempotency-Key is required");
    const existing = await this.prisma.idempotencyRecord.findUnique({
      where: { key },
    });
    if (existing)
      return this.prisma.emergencyCase.findUnique({
        where: { id: existing.resourceId },
        include: { owner: true },
      });
    const owner = await this.prisma.user.findFirst({
      where: { role: "CALL_HANDLER", active: true },
    });
    if (!owner)
      throw new BadRequestException("No on-duty case owner is configured");
    const record = await this.prisma.$transaction(async (tx) => {
      const seq = await tx.caseSequence.upsert({
        where: { regionCode: "JHB" },
        create: { regionCode: "JHB", value: 1 },
        update: { value: { increment: 1 } },
      });
      const record = await tx.emergencyCase.create({
        data: {
          caseNumber: `EC-${new Date().getFullYear()}-${String(seq.value).padStart(6, "0")}`,
          regionSequence: seq.value,
          ownerId: owner.id,
          callbackNumber: input.callbackNumber,
          symptoms: input.symptoms,
          latitude: input.latitude,
          longitude: input.longitude,
          accuracyMeters: input.accuracyMeters,
          address: input.address,
          landmark: input.landmark,
          building: input.building,
          floor: input.floor,
          accessInstructions: input.accessInstructions,
          requesterName: input.requesterName,
          events: {
            create: {
              actorId: owner.id,
              type: "CASE_RECEIVED",
              description: "Emergency request received. Case owner assigned.",
            },
          },
        },
      });
      await tx.locationUpdate.create({
        data: {
          caseId: record.id,
          actorId: owner.id,
          latitude: input.latitude,
          longitude: input.longitude,
          accuracyMeters: input.accuracyMeters,
          recordedAt: record.locationAt,
        },
      });
      await tx.idempotencyRecord.create({
        data: { key, resourceId: record.id },
      });
      await tx.auditRecord.create({
        data: {
          actorId: owner.id,
          action: "CREATE",
          entityType: "EmergencyCase",
          entityId: record.id,
        },
      });
      return record;
    });
    await this.events.publishCaseChanged(record.id, "CASE_RECEIVED");
    return record;
  }
  async list(user: any) {
    const dispatchRoles = [
      "CALL_HANDLER",
      "CLINICAL_SUPERVISOR",
      "SYSTEM_ADMIN",
    ];
    const hospitalRoles = [
      "HOSPITAL_RECEPTION",
      "CLINICIAN",
      "DUTY_COORDINATOR",
      "WARD_MANAGER",
    ];
    let where: any = { status: { not: "CLOSED" } };
    const activeGrants = await this.prisma.breakGlassAccess.findMany({
      where: { userId: user.sub, expiresAt: { gt: new Date() } },
      select: { caseId: true },
    });
    const grantedIds = activeGrants.map((grant) => grant.caseId);
    if (dispatchRoles.includes(user.role)) {
      /* control room access */
    } else if (user.role === "AMBULANCE_CREW")
      where = { ...where, OR: [{ ambulance: { crewUserId: user.sub } }, ...(grantedIds.length ? [{ id: { in: grantedIds } }] : [])] };
    else if (hospitalRoles.includes(user.role) && user.hospitalId)
      where = { ...where, OR: [{ hospitalId: user.hospitalId }, ...(grantedIds.length ? [{ id: { in: grantedIds } }] : [])] };
    else if (grantedIds.length)
      where = { ...where, id: { in: grantedIds } };
    else
      throw new ForbiddenException(
        "Role has no access to the active case queue",
      );
    const rows = await this.prisma.emergencyCase.findMany({
      where,
      include: { owner: true, ambulance: true, hospital: true, preAlert: true },
      orderBy: [{ createdAt: "asc" }],
    });
    if (user.role === "HOSPITAL_RECEPTION")
      return rows.map((row) => {
        const operational: Partial<typeof row> = { ...row };
        delete operational.callbackNumber;
        delete operational.requesterName;
        delete operational.latitude;
        delete operational.longitude;
        delete operational.accuracyMeters;
        delete operational.symptoms;
        return operational;
      });
    return rows;
  }
  async timeline(id: string, user: any) {
    await this.assertAccess(id, user);
    const events = await this.prisma.caseEvent.findMany({
      where: { caseId: id },
      include: { actor: true },
      orderBy: { eventAt: "asc" },
    });
    if (!events.length) {
      const item = await this.prisma.emergencyCase.findUnique({
        where: { id },
      });
      if (!item) throw new NotFoundException("Case not found");
    }
    return events.map((e) => ({
      id: e.id,
      type: e.type,
      description: e.description,
      actorName: e.actor.displayName,
      eventAt: e.eventAt,
      uploadedAt: e.uploadedAt,
    }));
  }
  async assertAccess(id: string, user: any) {
    if (
      ["CALL_HANDLER", "CLINICAL_SUPERVISOR", "SYSTEM_ADMIN"].includes(
        user.role,
      )
    )
      return;
    const emergencyGrant = await this.prisma.breakGlassAccess.findFirst({
      where: { caseId: id, userId: user.sub, expiresAt: { gt: new Date() } },
      select: { id: true },
    });
    if (emergencyGrant) return;
    const c = await this.prisma.emergencyCase.findUnique({
      where: { id },
      include: { ambulance: true },
    });
    if (!c) throw new NotFoundException("Case not found");
    if (user.role === "AMBULANCE_CREW" && c.ambulance?.crewUserId === user.sub)
      return;
    if (
      ["HOSPITAL_RECEPTION", "CLINICIAN", "DUTY_COORDINATOR", "WARD_MANAGER"].includes(
        user.role,
      ) &&
      user.hospitalId &&
      c.hospitalId === user.hospitalId
    )
      return;
    throw new ForbiddenException("Case is outside your assigned relationship");
  }
  async breakGlass(id: string, reason: string, user: any) {
    if (reason.trim().length < 10)
      throw new BadRequestException("Provide a clear emergency access reason of at least 10 characters");
    if (!["CALL_HANDLER", "CLINICAL_SUPERVISOR", "AMBULANCE_CREW", "HOSPITAL_RECEPTION", "CLINICIAN", "DUTY_COORDINATOR", "WARD_MANAGER", "SYSTEM_ADMIN"].includes(user.role))
      throw new ForbiddenException("Patient accounts cannot use emergency staff access");
    const c = await this.prisma.emergencyCase.findUnique({ where: { id }, select: { id: true, caseNumber: true } });
    if (!c) throw new NotFoundException("Case not found");
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
    await this.prisma.$transaction([
      this.prisma.breakGlassAccess.create({ data: { caseId: id, userId: user.sub, reason: reason.trim(), expiresAt } }),
      this.prisma.auditRecord.create({ data: { actorId: user.sub, action: "BREAK_GLASS_GRANTED", entityType: "EmergencyCase", entityId: id, reason: reason.trim() } }),
      this.prisma.caseEvent.create({ data: { caseId: id, actorId: user.sub, type: "BREAK_GLASS_GRANTED", description: "Emergency access granted for a documented reason; flagged for review." } }),
    ]);
    return { caseNumber: c.caseNumber, expiresAt, reviewRequired: true };
  }
  async breakGlassByCaseNumber(caseNumber: string, reason: string, user: any) {
    const c = await this.prisma.emergencyCase.findUnique({ where: { caseNumber }, select: { id: true } });
    if (!c) throw new NotFoundException("Case not found");
    return this.breakGlass(c.id, reason, user);
  }
}
