-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "Role" AS ENUM ('CALL_HANDLER', 'CLINICAL_SUPERVISOR', 'AMBULANCE_CREW', 'HOSPITAL_RECEPTION', 'CLINICIAN', 'DUTY_COORDINATOR', 'SYSTEM_ADMIN');

-- CreateEnum
CREATE TYPE "CaseStatus" AS ENUM ('RECEIVED', 'CALLBACK_CONFIRMED', 'TRIAGED', 'ASSIGNED', 'ACCEPTED', 'DEPARTED', 'AT_SCENE', 'ASSESSED', 'TRANSPORTING', 'AT_HOSPITAL', 'HANDOVER_ACCEPTED', 'CLOSED');

-- CreateEnum
CREATE TYPE "Priority" AS ENUM ('IMMEDIATE', 'URGENT', 'ROUTINE');

-- CreateEnum
CREATE TYPE "VehicleStatus" AS ENUM ('AVAILABLE', 'ASSIGNED', 'TRAVELLING', 'AT_SCENE', 'TRANSPORTING', 'AT_HOSPITAL', 'CLEANING', 'OFF_DUTY');

-- CreateEnum
CREATE TYPE "SpaceStatus" AS ENUM ('REQUESTED', 'ALLOCATED', 'PREPARING', 'READY', 'UNAVAILABLE');

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "role" "Role" NOT NULL,
    "passwordHash" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "hospitalId" TEXT,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmergencyCase" (
    "id" TEXT NOT NULL,
    "caseNumber" TEXT NOT NULL,
    "regionCode" TEXT NOT NULL DEFAULT 'JHB',
    "regionSequence" INTEGER NOT NULL,
    "status" "CaseStatus" NOT NULL DEFAULT 'RECEIVED',
    "priority" "Priority" NOT NULL DEFAULT 'URGENT',
    "ownerId" TEXT NOT NULL,
    "callbackNumber" TEXT NOT NULL,
    "requesterName" TEXT,
    "symptoms" TEXT[],
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "accuracyMeters" DOUBLE PRECISION NOT NULL,
    "address" TEXT,
    "landmark" TEXT,
    "building" TEXT,
    "floor" TEXT,
    "accessInstructions" TEXT,
    "locationAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "locationSharingActive" BOOLEAN NOT NULL DEFAULT true,
    "arrivedAt" TIMESTAMP(3),
    "ambulanceId" TEXT,
    "hospitalId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "closedAt" TIMESTAMP(3),

    CONSTRAINT "EmergencyCase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CaseEvent" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "metadata" JSONB,
    "eventAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CaseEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Ambulance" (
    "id" TEXT NOT NULL,
    "callSign" TEXT NOT NULL,
    "capability" TEXT NOT NULL,
    "equipment" TEXT[],
    "status" "VehicleStatus" NOT NULL DEFAULT 'AVAILABLE',
    "lastLatitude" DOUBLE PRECISION,
    "lastLongitude" DOUBLE PRECISION,
    "lastLocationAt" TIMESTAMP(3),
    "readinessConfirmedAt" TIMESTAMP(3),
    "crewUserId" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Ambulance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Hospital" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "services" TEXT[],

    CONSTRAINT "Hospital_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Ward" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "hospitalId" TEXT NOT NULL,

    CONSTRAINT "Ward_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CareSpace" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" "SpaceStatus" NOT NULL DEFAULT 'REQUESTED',
    "assignedStaffName" TEXT,
    "staffed" BOOLEAN NOT NULL DEFAULT false,
    "confirmedBy" TEXT,
    "confirmedAt" TIMESTAMP(3),
    "wardId" TEXT NOT NULL,

    CONSTRAINT "CareSpace_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PreAlert" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "senderId" TEXT NOT NULL,
    "receiverId" TEXT,
    "receivingClinician" TEXT,
    "escalationOwnerId" TEXT,
    "service" TEXT NOT NULL,
    "urgency" "Priority" NOT NULL,
    "supportNeeds" TEXT NOT NULL,
    "etaMinutes" INTEGER,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "acknowledgedAt" TIMESTAMP(3),
    "escalationCount" INTEGER NOT NULL DEFAULT 0,
    "escalatedAt" TIMESTAMP(3),

    CONSTRAINT "PreAlert_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Handover" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "receivingClinician" TEXT NOT NULL,
    "outstandingConcerns" TEXT,
    "arrivedAt" TIMESTAMP(3) NOT NULL,
    "acceptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "recordedBy" TEXT NOT NULL,

    CONSTRAINT "Handover_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditRecord" (
    "id" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "reason" TEXT,
    "eventAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IdempotencyRecord" (
    "key" TEXT NOT NULL,
    "resourceId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IdempotencyRecord_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "CaseSequence" (
    "regionCode" TEXT NOT NULL,
    "value" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "CaseSequence_pkey" PRIMARY KEY ("regionCode")
);

-- CreateIndex
CREATE UNIQUE INDEX "EmergencyCase_caseNumber_key" ON "EmergencyCase"("caseNumber");

-- CreateIndex
CREATE INDEX "EmergencyCase_status_priority_createdAt_idx" ON "EmergencyCase"("status", "priority", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "EmergencyCase_regionCode_regionSequence_key" ON "EmergencyCase"("regionCode", "regionSequence");

-- CreateIndex
CREATE INDEX "CaseEvent_caseId_eventAt_idx" ON "CaseEvent"("caseId", "eventAt");

-- CreateIndex
CREATE UNIQUE INDEX "Ambulance_callSign_key" ON "Ambulance"("callSign");

-- CreateIndex
CREATE UNIQUE INDEX "Ambulance_crewUserId_key" ON "Ambulance"("crewUserId");

-- CreateIndex
CREATE UNIQUE INDEX "PreAlert_caseId_key" ON "PreAlert"("caseId");

-- CreateIndex
CREATE UNIQUE INDEX "Handover_caseId_key" ON "Handover"("caseId");

-- CreateIndex
CREATE INDEX "AuditRecord_entityType_entityId_eventAt_idx" ON "AuditRecord"("entityType", "entityId", "eventAt");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmergencyCase" ADD CONSTRAINT "EmergencyCase_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmergencyCase" ADD CONSTRAINT "EmergencyCase_ambulanceId_fkey" FOREIGN KEY ("ambulanceId") REFERENCES "Ambulance"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmergencyCase" ADD CONSTRAINT "EmergencyCase_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CaseEvent" ADD CONSTRAINT "CaseEvent_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "EmergencyCase"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CaseEvent" ADD CONSTRAINT "CaseEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ambulance" ADD CONSTRAINT "Ambulance_crewUserId_fkey" FOREIGN KEY ("crewUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ward" ADD CONSTRAINT "Ward_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CareSpace" ADD CONSTRAINT "CareSpace_wardId_fkey" FOREIGN KEY ("wardId") REFERENCES "Ward"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PreAlert" ADD CONSTRAINT "PreAlert_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "EmergencyCase"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PreAlert" ADD CONSTRAINT "PreAlert_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PreAlert" ADD CONSTRAINT "PreAlert_receiverId_fkey" FOREIGN KEY ("receiverId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PreAlert" ADD CONSTRAINT "PreAlert_escalationOwnerId_fkey" FOREIGN KEY ("escalationOwnerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Handover" ADD CONSTRAINT "Handover_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "EmergencyCase"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditRecord" ADD CONSTRAINT "AuditRecord_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

