import { PrismaClient, Role } from "@prisma/client";
import { scryptSync } from "node:crypto";
const prisma = new PrismaClient();
async function main() {
  const users: Record<string, string> = {
    CALL_HANDLER: "Mathabatha Mokoena",
    CLINICAL_SUPERVISOR: "Sne Maseko",
    AMBULANCE_CREW: "Phumzile Dlamini",
    HOSPITAL_RECEPTION: "Zesuliwe Nobuntu",
    CLINICIAN: "Dr N. Khumalo",
    DUTY_COORDINATOR: "Duty Coordinator",
    SYSTEM_ADMIN: "Platform Admin",
  };
  for (const [role, displayName] of Object.entries(users)) {
    const id = `demo-${role.toLowerCase()}`;
    const passwordHash = scryptSync(
      "CareDemo2026!",
      `ecp-user:${id}:${displayName}`,
      64,
    ).toString("hex");
    await prisma.user.upsert({
      where: { id },
      create: { id, displayName, role: role as Role, passwordHash },
      update: { displayName, role: role as Role, passwordHash, active: true },
    });
  }
  const hospital = await prisma.hospital.upsert({
    where: { id: "demo-hospital" },
    create: {
      id: "demo-hospital",
      name: "Central District Hospital",
      services: ["MATERNITY", "TRAUMA"],
    },
    update: {
      name: "Central District Hospital",
      services: ["MATERNITY", "TRAUMA"],
    },
  });
  await prisma.user.updateMany({
    where: {
      id: {
        in: [
          "demo-hospital_reception",
          "demo-clinician",
          "demo-duty_coordinator",
        ],
      },
    },
    data: { hospitalId: hospital.id },
  });
  const ward = await prisma.ward.upsert({
    where: { id: "demo-maternity-ward" },
    create: {
      id: "demo-maternity-ward",
      name: "Maternity and Emergency Receiving",
      hospitalId: hospital.id,
    },
    update: {
      name: "Maternity and Emergency Receiving",
      hospitalId: hospital.id,
    },
  });
  await prisma.careSpace.upsert({
    where: { id: "demo-care-space-1" },
    create: {
      id: "demo-care-space-1",
      name: "Receiving bay 1",
      wardId: ward.id,
      status: "PREPARING",
    },
    update: { name: "Receiving bay 1", wardId: ward.id },
  });
  await prisma.careSpace.upsert({
    where: { id: "demo-care-space-2" },
    create: {
      id: "demo-care-space-2",
      name: "Receiving bay 2",
      wardId: ward.id,
      status: "REQUESTED",
    },
    update: { name: "Receiving bay 2", wardId: ward.id },
  });
  for (const [id, callSign, capability, equipment, crewUserId] of [
    [
      "demo-ambulance-1",
      "Alpha 12",
      "ADVANCED",
      ["MATERNITY", "TRAUMA"],
      "demo-ambulance_crew",
    ],
    ["demo-ambulance-2", "Bravo 04", "BASIC", ["TRAUMA"], null],
  ] as const)
    await prisma.ambulance.upsert({
      where: { id },
      create: {
        id,
        callSign,
        capability,
        equipment: [...equipment],
        crewUserId,
        status: "AVAILABLE",
        readinessConfirmedAt: new Date(),
      },
      update: {
        callSign,
        capability,
        equipment: [...equipment],
        crewUserId,
        status: "AVAILABLE",
        readinessConfirmedAt: new Date(),
      },
    });
  const owner = await prisma.user.findUniqueOrThrow({
    where: { id: "demo-call_handler" },
  });
  const demoCases = [
    {
      id: "demo-case-maternity-1",
      caseNumber: "DEMO-2026-000001",
      regionSequence: 1,
      priority: "IMMEDIATE" as const,
      symptoms: ["Maternity assistance requested"],
      callbackNumber: "000000001",
      latitude: -26.2041,
      longitude: 28.0473,
      address: "Demo pickup area, central Johannesburg",
      status: "TRIAGED" as const,
      description: "Synthetic maternity scenario ready for ambulance dispatch.",
    },
    {
      id: "demo-case-injury-1",
      caseNumber: "DEMO-2026-000002",
      regionSequence: 2,
      priority: "URGENT" as const,
      symptoms: ["Injury assessment requested"],
      callbackNumber: "000000002",
      latitude: -26.1935,
      longitude: 28.034,
      address: "Demo pickup area, Johannesburg",
      status: "RECEIVED" as const,
      description: "Synthetic injury scenario awaiting dispatcher callback.",
    },
  ];
  for (const item of demoCases) {
    await prisma.emergencyCase.upsert({
      where: { id: item.id },
      create: {
        id: item.id,
        caseNumber: item.caseNumber,
        regionCode: "DEMO",
        regionSequence: item.regionSequence,
        priority: item.priority,
        symptoms: item.symptoms,
        callbackNumber: item.callbackNumber,
        latitude: item.latitude,
        longitude: item.longitude,
        accuracyMeters: 25,
        address: item.address,
        ownerId: owner.id,
        status: item.status,
      },
      update: {
        caseNumber: item.caseNumber,
        priority: item.priority,
        symptoms: item.symptoms,
        callbackNumber: item.callbackNumber,
        latitude: item.latitude,
        longitude: item.longitude,
        accuracyMeters: 25,
        address: item.address,
        ownerId: owner.id,
      },
    });
    const event = await prisma.caseEvent.findFirst({
      where: { caseId: item.id, type: "CASE_RECEIVED" },
    });
    if (!event) {
      await prisma.caseEvent.create({
        data: {
          caseId: item.id,
          actorId: owner.id,
          type: "CASE_RECEIVED",
          description: item.description,
        },
      });
      await prisma.auditRecord.create({
        data: {
          actorId: owner.id,
          action: "CREATE_DEMO_CASE",
          entityType: "EmergencyCase",
          entityId: item.id,
        },
      });
    }
    const location = await prisma.locationUpdate.findFirst({
      where: { caseId: item.id, ambulanceId: null },
    });
    if (!location)
      await prisma.locationUpdate.create({
        data: {
          caseId: item.id,
          actorId: owner.id,
          latitude: item.latitude,
          longitude: item.longitude,
          accuracyMeters: 25,
          recordedAt: new Date(),
        },
      });
  }
  console.log(
    "Synthetic demo staff, hospital resources and maternity/injury cases are ready.",
  );
}
main().finally(() => prisma.$disconnect());
