import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { PrismaService } from "../../prisma.service";
import { canTransition } from "./lifecycle";
import { EventsGateway } from "./events.gateway";

@Injectable()
export class OperationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventsGateway,
  ) {}
  resources() {
    return this.prisma.ambulance.findMany({
      where: { status: "AVAILABLE", readinessConfirmedAt: { not: null }, crewUserId: { not: null } },
      orderBy: { callSign: "asc" },
    });
  }
  trackedAmbulances() {
    return this.prisma.ambulance.findMany({
      where: { status: { not: "OFF_DUTY" } },
      include: { crew: { select: { id: true, displayName: true } } },
      orderBy: { callSign: "asc" },
    });
  }
  myAmbulance(userId: string) {
    return this.prisma.ambulance.findUnique({
      where: { crewUserId: userId },
      select: { id: true, callSign: true, status: true, readinessConfirmedAt: true, lastLatitude: true, lastLongitude: true, lastLocationAt: true },
    });
  }
  async metrics() {
    const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const rows = await this.prisma.emergencyCase.findMany({
      where: { createdAt: { gte: since } },
      select: { id: true, caseNumber: true, status: true, priority: true, owner: { select: { displayName: true } }, createdAt: true, events: { select: { type: true, eventAt: true } } },
    });
    const distribution = (key: "status" | "priority") => Object.fromEntries(
      [...new Set(rows.map((row) => row[key]))].map((value) => [value, rows.filter((row) => row[key] === value).length]),
    );
    const dispatchBuckets = { under2Minutes: 0, between2And5Minutes: 0, over5Minutes: 0, notYetDispatched: 0 };
    for (const row of rows) {
      const assigned = row.events.find((event) => event.type === "DISPATCH_ASSIGNED");
      if (!assigned) dispatchBuckets.notYetDispatched++;
      else {
        const mins = (assigned.eventAt.getTime() - row.createdAt.getTime()) / 60000;
        if (mins < 2) dispatchBuckets.under2Minutes++;
        else if (mins < 5) dispatchBuckets.between2And5Minutes++;
        else dispatchBuckets.over5Minutes++;
      }
    }
    const [failedDeliveries, awaitingAcknowledgement] = await Promise.all([
      this.prisma.notificationDelivery.count({ where: { status: "FAILED", sentAt: { gte: since } } }),
      this.prisma.notificationDelivery.count({ where: { status: "SENT", sentAt: { gte: since } } }),
    ]);
    return {
      periodStartedAt: since.toISOString(), totalCases: rows.length,
      statusDistribution: distribution("status"), priorityDistribution: distribution("priority"),
      dispatchDelayDistribution: dispatchBuckets,
      queueOwners: Object.fromEntries([...new Set(rows.map((row) => row.owner.displayName))].map((name) => [name, rows.filter((row) => row.owner.displayName === name && row.status !== "CLOSED").length])),
      failedDeliveries, awaitingAcknowledgement,
    };
  }
  deliveryFailures() {
    return this.prisma.notificationDelivery.findMany({
      where: { status: "FAILED" },
      include: { emergencyCase: { select: { caseNumber: true, status: true } }, owner: { select: { displayName: true, role: true } } },
      orderBy: { failedAt: "desc" }, take: 100,
    });
  }
  private async event(
    caseId: string,
    actorId: string,
    type: string,
    description: string,
  ) {
    await this.prisma.$transaction([
      this.prisma.caseEvent.create({
        data: { caseId, actorId, type, description },
      }),
      this.prisma.auditRecord.create({
        data: {
          actorId,
          action: type,
          entityType: "EmergencyCase",
          entityId: caseId,
        },
      }),
    ]);
    await this.events.publishCaseChanged(caseId, type);
  }
  async triage(id: string, dto: any, user: any) {
    if (
      !["CALL_HANDLER", "CLINICAL_SUPERVISOR", "SYSTEM_ADMIN"].includes(
        user.role,
      )
    )
      throw new BadRequestException("Role cannot set clinical priority");
    if (!["IMMEDIATE", "URGENT", "ROUTINE"].includes(dto.priority))
      throw new BadRequestException(
        "Priority must be immediate, urgent or routine",
      );
    const c = await this.prisma.emergencyCase.findUnique({ where: { id } });
    if (!c) throw new NotFoundException("Case not found");
    if (!["RECEIVED", "CALLBACK_CONFIRMED", "TRIAGED"].includes(c.status))
      throw new BadRequestException("Case can no longer be triaged");
    const changed = await this.prisma.emergencyCase.update({
      where: { id },
      data: { status: "TRIAGED", priority: dto.priority },
    });
    await this.event(
      id,
      user.sub,
      "CASE_TRIAGED",
      `Priority set to ${dto.priority.toLowerCase()}; callback confirmed by dispatcher.`,
    );
    return changed;
  }
  async dispatch(id: string, dto: any, user: any) {
    if (
      !["CALL_HANDLER", "CLINICAL_SUPERVISOR", "SYSTEM_ADMIN"].includes(
        user.role,
      )
    )
      throw new BadRequestException("Role cannot dispatch vehicles");
    const current = await this.prisma.emergencyCase.findUnique({
      where: { id },
    });
    if (!current) throw new NotFoundException("Case not found");
    if (current.status !== "TRIAGED")
      throw new BadRequestException(
        "Confirm callback and triage the case before dispatch",
      );
    const vehicle = await this.prisma.ambulance.findUnique({
      where: { id: dto.ambulanceId },
    });
    if (
      !vehicle ||
      vehicle.status !== "AVAILABLE" ||
      !vehicle.readinessConfirmedAt ||
      !vehicle.crewUserId
    )
      throw new BadRequestException("Ambulance is not confirmed available");
    const requestedService = current.symptoms.some((s) =>
      /labour|pregnan|maternity/i.test(s),
    )
      ? "MATERNITY"
      : current.symptoms.some((s) => /injur|trauma/i.test(s))
        ? "TRAUMA"
        : undefined;
    if (requestedService && !vehicle.equipment.includes(requestedService))
      throw new BadRequestException(
        `Selected ambulance is not equipped for ${requestedService.toLowerCase()}`,
      );
    const hospital = await this.prisma.hospital.findUnique({
      where: { id: dto.hospitalId },
    });
    if (!hospital)
      throw new BadRequestException("Select a valid receiving hospital");
    if (requestedService && !hospital.services.includes(requestedService))
      throw new BadRequestException(
        "Receiving hospital does not list the required service",
      );
    await this.prisma.$transaction(async (tx) => {
      const reserved = await tx.ambulance.updateMany({
        where: {
          id: vehicle.id,
          status: "AVAILABLE",
          readinessConfirmedAt: { not: null },
        },
        data: { status: "ASSIGNED" },
      });
      if (reserved.count !== 1)
        throw new BadRequestException("Ambulance was assigned to another case");
      const c = await tx.emergencyCase.update({
        where: { id },
        data: {
          ambulanceId: vehicle.id,
          hospitalId: dto.hospitalId,
          status: "ASSIGNED",
          dispatchAssignedAt: new Date(),
          dispatchResponseDueAt: new Date(Date.now() + Number(process.env.DISPATCH_RESPONSE_TIMEOUT_SECONDS ?? 90) * 1000),
        },
      });
      await tx.caseEvent.create({
        data: {
          caseId: id,
          actorId: user.sub,
          type: "DISPATCH_ASSIGNED",
          description: `${vehicle.callSign} assigned to ${c.caseNumber}`,
        },
      });
      await tx.auditRecord.create({
        data: {
          actorId: user.sub,
          action: "DISPATCH_ASSIGNED",
          entityType: "EmergencyCase",
          entityId: id,
        },
      });
      if (vehicle.crewUserId)
        await tx.notificationDelivery.create({
          data: {
            caseId: id,
            ownerId: vehicle.crewUserId,
            type: "CREW_ASSIGNMENT",
            status: "SENT",
          },
        });
    });
    await this.events.publishCaseChanged(id, "DISPATCH_ASSIGNED");
    return this.prisma.emergencyCase.findUnique({
      where: { id },
      include: { ambulance: true, hospital: true },
    });
  }
  async assignmentResponse(id: string, dto: any, user: any) {
    if (user.role !== "AMBULANCE_CREW" && user.role !== "SYSTEM_ADMIN")
      throw new BadRequestException("Only the assigned crew can respond");
    const c = await this.prisma.emergencyCase.findUnique({
      where: { id },
      include: { ambulance: true },
    });
    if (!c || !c.ambulance)
      throw new NotFoundException("Assigned case not found");
    if (c.ambulance.crewUserId !== user.sub && user.role !== "SYSTEM_ADMIN")
      throw new BadRequestException(
        "This ambulance is not assigned to your crew account",
      );
    if (c.status !== "ASSIGNED")
      throw new BadRequestException(
        "This assignment is no longer awaiting a response",
      );
    if (dto.response === "ACCEPTED") {
      await this.prisma.emergencyCase.update({
        where: { id },
        data: { status: "ACCEPTED", dispatchResponseDueAt: null },
      });
      await this.event(
        id,
        user.sub,
        "DISPATCH_ACCEPTED",
        `${c.ambulance.callSign} assignment accepted by crew.`,
      );
      await this.prisma.notificationDelivery.updateMany({
        where: { caseId: id, type: "CREW_ASSIGNMENT", ownerId: user.sub, acknowledgedAt: null },
        data: { status: "ACKNOWLEDGED", deliveredAt: new Date(), acknowledgedAt: new Date() },
      });
      return { status: "ACCEPTED" };
    }
    if (dto.response === "DECLINED") {
      await this.prisma.$transaction(async (tx) => {
        await tx.emergencyCase.update({
          where: { id },
          data: { status: "TRIAGED", ambulanceId: null, dispatchResponseDueAt: null },
        });
        await tx.ambulance.update({
          where: { id: c.ambulance!.id },
          data: { status: "AVAILABLE" },
        });
        await tx.caseEvent.create({
          data: {
            caseId: id,
            actorId: user.sub,
            type: "DISPATCH_DECLINED",
            description: `${c.ambulance!.callSign} declined; dispatch must reassign.`,
          },
        });
        await tx.auditRecord.create({
          data: {
            actorId: user.sub,
            action: "DISPATCH_DECLINED",
            entityType: "EmergencyCase",
            entityId: id,
          },
        });
        await tx.notificationDelivery.updateMany({
          where: { caseId: id, type: "CREW_ASSIGNMENT", ownerId: user.sub, acknowledgedAt: null },
          data: { status: "DECLINED", deliveredAt: new Date(), acknowledgedAt: new Date() },
        });
      });
      await this.events.publishCaseChanged(id, "DISPATCH_DECLINED");
      return { status: "TRIAGED", reassignmentRequired: true };
    }
    throw new BadRequestException("Response must be ACCEPTED or DECLINED");
  }
  async updateStatus(id: string, dto: any, user: any) {
    if (
      ![
        "AMBULANCE_CREW",
        "CALL_HANDLER",
        "CLINICAL_SUPERVISOR",
        "SYSTEM_ADMIN",
      ].includes(user.role)
    )
      throw new BadRequestException("Role cannot update case status");
    const c = await this.prisma.emergencyCase.findUnique({
      where: { id },
      include: { ambulance: true },
    });
    if (!c) throw new NotFoundException("Case not found");
    if (user.role === "AMBULANCE_CREW" && c.ambulance?.crewUserId !== user.sub)
      throw new BadRequestException("Case is outside your assigned ambulance");
    if (!canTransition(c.status, dto.status))
      throw new BadRequestException(
        `Invalid transition from ${c.status} to ${dto.status}`,
      );
    const valid = [
      "CALLBACK_CONFIRMED",
      "TRIAGED",
      "ACCEPTED",
      "DEPARTED",
      "AT_SCENE",
      "ASSESSED",
      "TRANSPORTING",
      "AT_HOSPITAL",
      "CLOSED",
    ];
    if (!valid.includes(dto.status))
      throw new BadRequestException("Unsupported status");
    if (dto.status === "CLOSED" && (c.status !== "HANDOVER_ACCEPTED" || !c.arrivedAt))
      throw new BadRequestException("A case can close only after arrival and accepted handover");
    if (dto.status === "CLOSED" && !["CALL_HANDLER", "CLINICAL_SUPERVISOR", "SYSTEM_ADMIN"].includes(user.role))
      throw new BadRequestException("Only dispatch leads can close a reconciled case");
    const changed = await this.prisma.emergencyCase.update({
      where: { id },
      data: dto.status === "CLOSED"
        ? { status: dto.status, closedAt: new Date(), locationSharingActive: false }
        : { status: dto.status },
    });
    if (dto.status === "CLOSED" && c.ambulanceId)
      await this.prisma.ambulance.update({
        where: { id: c.ambulanceId },
        data: { status: "CLEANING", readinessConfirmedAt: null },
      });
    const vehicleStatus: Record<string, string> = {
      DEPARTED: "TRAVELLING",
      AT_SCENE: "AT_SCENE",
      TRANSPORTING: "TRANSPORTING",
      AT_HOSPITAL: "AT_HOSPITAL",
    };
    if (c.ambulanceId && vehicleStatus[dto.status])
      await this.prisma.ambulance.update({
        where: { id: c.ambulanceId },
        data: { status: vehicleStatus[dto.status] as any },
      });
    await this.event(
      id,
      user.sub,
      "STATUS_" + dto.status,
      `Status updated to ${dto.status.replaceAll("_", " ").toLowerCase()}${dto.delayReason ? `: ${dto.delayReason}` : ""}`,
    );
    return changed;
  }
  async preAlert(id: string, dto: any, user: any) {
    if (user.role !== "AMBULANCE_CREW" && user.role !== "SYSTEM_ADMIN")
      throw new BadRequestException("Only ambulance crew can send a pre-alert");
    const c = await this.prisma.emergencyCase.findUnique({ where: { id } });
    if (!c) throw new NotFoundException("Case not found");
    const assigned = await this.prisma.emergencyCase.findUnique({
      where: { id },
      include: { ambulance: true },
    });
    if (
      assigned?.ambulance?.crewUserId !== user.sub &&
      user.role !== "SYSTEM_ADMIN"
    )
      throw new BadRequestException("Case is outside your assigned ambulance");
    const p = await this.prisma.preAlert.upsert({
      where: { caseId: id },
      create: {
        caseId: id,
        senderId: user.sub,
        service: dto.service,
        urgency: dto.urgency,
        supportNeeds: dto.supportNeeds,
        etaMinutes: dto.etaMinutes,
      },
      update: {
        senderId: user.sub,
        service: dto.service,
        urgency: dto.urgency,
        supportNeeds: dto.supportNeeds,
        etaMinutes: dto.etaMinutes,
        sentAt: new Date(),
        acknowledgedAt: null,
      },
    });
    const target = c.hospitalId
      ? await this.prisma.user.findFirst({ where: { hospitalId: c.hospitalId, role: { in: ["HOSPITAL_RECEPTION", "CLINICIAN"] }, active: true } })
      : null;
    if (target)
      await this.prisma.notificationDelivery.create({
        data: { caseId: id, ownerId: target.id, type: "HOSPITAL_PRE_ALERT", status: "SENT" },
      });
    await this.event(
      id,
      user.sub,
      "PRE_ALERT_SENT",
      `${dto.service} pre-alert sent; acknowledgement pending.`,
    );
    return p;
  }
  async acknowledge(id: string, dto: any, user: any) {
    if (
      ![
        "CLINICIAN",
        "HOSPITAL_RECEPTION",
        "DUTY_COORDINATOR",
        "SYSTEM_ADMIN",
      ].includes(user.role)
    )
      throw new BadRequestException("Role cannot acknowledge pre-alerts");
    const p = await this.prisma.preAlert.findUnique({ where: { caseId: id } });
    if (!p) throw new NotFoundException("Pre-alert not found");
    const c = await this.prisma.emergencyCase.findUnique({ where: { id } });
    const staff = await this.prisma.user.findUnique({
      where: { id: user.sub },
    });
    if (
      user.role !== "SYSTEM_ADMIN" &&
      (!staff?.hospitalId || staff.hospitalId !== c?.hospitalId)
    )
      throw new BadRequestException("Case is outside your hospital");
    const ack = await this.prisma.preAlert.update({
      where: { caseId: id },
      data: {
        receiverId: user.sub,
        receivingClinician: dto.receivingClinician,
        acknowledgedAt: new Date(),
      },
    });
    await this.prisma.notificationDelivery.updateMany({
      where: { caseId: id, type: { in: ["HOSPITAL_PRE_ALERT", "PRE_ALERT_ESCALATION"] }, acknowledgedAt: null },
      data: { status: "ACKNOWLEDGED", deliveredAt: new Date(), acknowledgedAt: new Date() },
    });
    await this.event(
      id,
      user.sub,
      "PRE_ALERT_ACKNOWLEDGED",
      `Pre-alert acknowledged by ${dto.receivingClinician}`,
    );
    return ack;
  }
  async arrival(id: string, user: any) {
    const c = await this.prisma.emergencyCase.findUnique({
      where: { id },
      include: { ambulance: true },
    });
    if (!c) throw new NotFoundException("Case not found");
    if (
      ![
        "CALL_HANDLER",
        "AMBULANCE_CREW",
        "CLINICAL_SUPERVISOR",
        "SYSTEM_ADMIN",
        "HOSPITAL_RECEPTION",
        "CLINICIAN",
      ].includes(user.role)
    )
      throw new BadRequestException("Role cannot record arrival");
    if (user.role === "AMBULANCE_CREW" && c.ambulance?.crewUserId !== user.sub)
      throw new BadRequestException("Case is outside your assigned ambulance");
    if (["HOSPITAL_RECEPTION", "CLINICIAN"].includes(user.role)) {
      const staff = await this.prisma.user.findUnique({
        where: { id: user.sub },
      });
      if (staff?.hospitalId !== c.hospitalId)
        throw new BadRequestException("Case is outside your hospital");
    }
    if (c.status !== "AT_HOSPITAL" || c.arrivedAt)
      throw new BadRequestException(
        "Arrival must be recorded once after reaching the hospital",
      );
    const r = await this.prisma.emergencyCase.update({
      where: { id },
      data: { arrivedAt: new Date() },
    });
    await this.event(
      id,
      user.sub,
      "ARRIVAL_RECORDED",
      "Ambulance arrival recorded. Clinical handover is still pending.",
    );
    return r;
  }
  async handover(id: string, dto: any, user: any) {
    if (!["CLINICIAN", "AMBULANCE_CREW", "SYSTEM_ADMIN"].includes(user.role))
      throw new BadRequestException("Role cannot record handover");
    const c = await this.prisma.emergencyCase.findUnique({
      where: { id },
      include: { ambulance: true, preAlert: true },
    });
    if (!c) throw new NotFoundException("Case not found");
    if (user.role === "AMBULANCE_CREW" && c.ambulance?.crewUserId !== user.sub)
      throw new BadRequestException("Case is outside your assigned ambulance");
    if (user.role === "CLINICIAN") {
      const staff = await this.prisma.user.findUnique({
        where: { id: user.sub },
      });
      if (staff?.hospitalId !== c.hospitalId)
        throw new BadRequestException("Case is outside your hospital");
    }
    if (c.status !== "AT_HOSPITAL" || !c.arrivedAt)
      throw new BadRequestException("Record physical arrival before handover");
    if (!c.preAlert?.acknowledgedAt)
      throw new BadRequestException(
        "Hospital must acknowledge the pre-alert before handover",
      );
    const h = await this.prisma.handover.upsert({
      where: { caseId: id },
      create: {
        caseId: id,
        receivingClinician: dto.receivingClinician,
        outstandingConcerns: dto.outstandingConcerns,
        arrivedAt: c.arrivedAt,
        recordedBy: user.sub,
      },
      update: {
        receivingClinician: dto.receivingClinician,
        outstandingConcerns: dto.outstandingConcerns,
        acceptedAt: new Date(),
        recordedBy: user.sub,
      },
    });
    await this.prisma.emergencyCase.update({
      where: { id },
      data: { status: "HANDOVER_ACCEPTED" },
    });
    await this.event(
      id,
      user.sub,
      "HANDOVER_ACCEPTED",
      `Clinical handover accepted by ${dto.receivingClinician}`,
    );
    return h;
  }
  async ambulanceLocation(id: string, dto: any, user: any) {
    if (user.role !== "AMBULANCE_CREW")
      throw new BadRequestException("Only ambulance crew can send vehicle location");
    const c = await this.prisma.emergencyCase.findUnique({ where: { id }, include: { ambulance: true } });
    if (!c?.ambulance || c.ambulance.crewUserId !== user.sub)
      throw new BadRequestException("Case is outside your assigned ambulance");
    if (c.closedAt || !c.locationSharingActive)
      throw new BadRequestException("Location sharing has ended for this emergency");
    const recordedAt = dto.recordedAt ? new Date(dto.recordedAt) : new Date();
    if (recordedAt.getTime() > Date.now() + 5 * 60 * 1000)
      throw new BadRequestException("Location timestamp cannot be in the future");
    const update = await this.prisma.locationUpdate.create({
      data: { caseId: id, ambulanceId: c.ambulance.id, actorId: user.sub, latitude: dto.latitude, longitude: dto.longitude, accuracyMeters: dto.accuracyMeters, recordedAt },
    });
    if (!c.ambulance.lastLocationAt || recordedAt > c.ambulance.lastLocationAt)
      await this.prisma.ambulance.update({
        where: { id: c.ambulance.id },
        data: { lastLatitude: dto.latitude, lastLongitude: dto.longitude, lastLocationAt: recordedAt },
      });
    await this.prisma.auditRecord.create({ data: { actorId: user.sub, action: "AMBULANCE_LOCATION_UPDATED", entityType: "EmergencyCase", entityId: id } });
    await this.events.publishCaseChanged(id, "AMBULANCE_LOCATION_UPDATED");
    return { id: update.id, recordedAt: update.recordedAt, uploadedAt: update.uploadedAt, accuracyMeters: update.accuracyMeters };
  }
  async correctPickupLocation(id: string, dto: any, user: any) {
    if (!["CALL_HANDLER", "CLINICAL_SUPERVISOR", "SYSTEM_ADMIN"].includes(user.role))
      throw new BadRequestException("Role cannot correct pickup locations");
    const c = await this.prisma.emergencyCase.findUnique({ where: { id } });
    if (!c) throw new NotFoundException("Case not found");
    if (!c.locationSharingActive || c.closedAt) throw new BadRequestException("Case location is no longer active");
    const recordedAt = dto.recordedAt ? new Date(dto.recordedAt) : new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.emergencyCase.update({ where: { id }, data: { latitude: dto.latitude, longitude: dto.longitude, accuracyMeters: dto.accuracyMeters, locationAt: recordedAt } });
      await tx.locationUpdate.create({ data: { caseId: id, actorId: user.sub, latitude: dto.latitude, longitude: dto.longitude, accuracyMeters: dto.accuracyMeters, recordedAt } });
      await tx.caseEvent.create({ data: { caseId: id, actorId: user.sub, type: "PICKUP_LOCATION_CORRECTED", description: "Dispatcher corrected the confirmed pickup location." } });
      await tx.auditRecord.create({ data: { actorId: user.sub, action: "PICKUP_LOCATION_CORRECTED", entityType: "EmergencyCase", entityId: id } });
      return row;
    });
    await this.events.publishCaseChanged(id, "PICKUP_LOCATION_CORRECTED");
    return updated;
  }
  async locations(id: string, user: any) {
    await this.assertCaseAccess(id, user);
    return this.prisma.locationUpdate.findMany({ where: { caseId: id }, orderBy: { recordedAt: "desc" }, take: 100, select: { id: true, latitude: true, longitude: true, accuracyMeters: true, recordedAt: true, uploadedAt: true, actor: { select: { displayName: true, role: true } } } });
  }
  private async assertCaseAccess(id: string, user: any) {
    const c = await this.prisma.emergencyCase.findUnique({ where: { id }, include: { ambulance: true } });
    if (!c) throw new NotFoundException("Case not found");
    if (["CALL_HANDLER", "CLINICAL_SUPERVISOR", "SYSTEM_ADMIN"].includes(user.role)) return;
    const grant = await this.prisma.breakGlassAccess.findFirst({ where: { caseId: id, userId: user.sub, expiresAt: { gt: new Date() } }, select: { id: true } });
    if (grant) return;
    if (user.role === "AMBULANCE_CREW" && c.ambulance?.crewUserId === user.sub) return;
    if (["HOSPITAL_RECEPTION", "CLINICIAN", "DUTY_COORDINATOR", "WARD_MANAGER"].includes(user.role) && user.hospitalId === c.hospitalId) return;
    throw new BadRequestException("Case is outside your assigned relationship");
  }
  async setAmbulanceReadiness(id: string, dto: any, user: any) {
    const vehicle = await this.prisma.ambulance.findUnique({ where: { id } });
    if (!vehicle) throw new NotFoundException("Ambulance not found");
    if (!["AMBULANCE_CREW", "CLINICAL_SUPERVISOR", "SYSTEM_ADMIN"].includes(user.role))
      throw new BadRequestException("Role cannot update ambulance readiness");
    if (user.role === "AMBULANCE_CREW" && vehicle.crewUserId !== user.sub)
      throw new BadRequestException("Ambulance is outside your crew account");
    if (!["AVAILABLE", "CLEANING", "OFF_DUTY"].includes(dto.status))
      throw new BadRequestException("Readiness status must be available, cleaning or off duty");
    if (dto.status === "AVAILABLE" && (!dto.cleaned || !dto.restocked || !dto.ready))
      throw new BadRequestException("Confirm cleaning, restocking and readiness before making an ambulance available");
    return this.prisma.ambulance.update({
      where: { id },
      data: { status: dto.status, readinessConfirmedAt: dto.status === "AVAILABLE" ? new Date() : null },
    });
  }
}
