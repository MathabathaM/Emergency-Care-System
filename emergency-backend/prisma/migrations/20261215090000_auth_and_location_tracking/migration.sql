ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'PATIENT';
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'WARD_MANAGER';

ALTER TABLE "User"
  ADD COLUMN "mfaEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "mfaSecret" TEXT;

ALTER TABLE "EmergencyCase"
  ADD COLUMN "dispatchAssignedAt" TIMESTAMP(3),
  ADD COLUMN "dispatchResponseDueAt" TIMESTAMP(3);

CREATE TABLE "RefreshToken" (
  "id" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "revokedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "RefreshToken_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "RefreshToken_tokenHash_key" ON "RefreshToken"("tokenHash");
CREATE INDEX "RefreshToken_userId_expiresAt_idx" ON "RefreshToken"("userId", "expiresAt");
ALTER TABLE "RefreshToken" ADD CONSTRAINT "RefreshToken_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "LocationUpdate" (
  "id" TEXT NOT NULL,
  "caseId" TEXT,
  "ambulanceId" TEXT,
  "actorId" TEXT NOT NULL,
  "latitude" DOUBLE PRECISION NOT NULL,
  "longitude" DOUBLE PRECISION NOT NULL,
  "accuracyMeters" DOUBLE PRECISION NOT NULL,
  "recordedAt" TIMESTAMP(3) NOT NULL,
  "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LocationUpdate_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "LocationUpdate_caseId_recordedAt_idx" ON "LocationUpdate"("caseId", "recordedAt");
CREATE INDEX "LocationUpdate_ambulanceId_recordedAt_idx" ON "LocationUpdate"("ambulanceId", "recordedAt");
ALTER TABLE "LocationUpdate" ADD CONSTRAINT "LocationUpdate_caseId_fkey"
  FOREIGN KEY ("caseId") REFERENCES "EmergencyCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LocationUpdate" ADD CONSTRAINT "LocationUpdate_ambulanceId_fkey"
  FOREIGN KEY ("ambulanceId") REFERENCES "Ambulance"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LocationUpdate" ADD CONSTRAINT "LocationUpdate_actorId_fkey"
  FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "NotificationDelivery" (
  "id" TEXT NOT NULL,
  "caseId" TEXT NOT NULL,
  "ownerId" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'SENT',
  "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "deliveredAt" TIMESTAMP(3),
  "acknowledgedAt" TIMESTAMP(3),
  "failedAt" TIMESTAMP(3),
  "failureReason" TEXT,
  CONSTRAINT "NotificationDelivery_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "NotificationDelivery_ownerId_status_sentAt_idx" ON "NotificationDelivery"("ownerId", "status", "sentAt");
CREATE INDEX "NotificationDelivery_caseId_sentAt_idx" ON "NotificationDelivery"("caseId", "sentAt");
ALTER TABLE "NotificationDelivery" ADD CONSTRAINT "NotificationDelivery_caseId_fkey"
  FOREIGN KEY ("caseId") REFERENCES "EmergencyCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "NotificationDelivery" ADD CONSTRAINT "NotificationDelivery_ownerId_fkey"
  FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
