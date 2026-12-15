CREATE TABLE "BreakGlassAccess" (
  "id" TEXT NOT NULL,
  "caseId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "reviewedAt" TIMESTAMP(3),
  "reviewNote" TEXT,
  CONSTRAINT "BreakGlassAccess_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "BreakGlassAccess_userId_caseId_expiresAt_idx" ON "BreakGlassAccess"("userId", "caseId", "expiresAt");
CREATE INDEX "BreakGlassAccess_reviewedAt_createdAt_idx" ON "BreakGlassAccess"("reviewedAt", "createdAt");
ALTER TABLE "BreakGlassAccess" ADD CONSTRAINT "BreakGlassAccess_caseId_fkey"
  FOREIGN KEY ("caseId") REFERENCES "EmergencyCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BreakGlassAccess" ADD CONSTRAINT "BreakGlassAccess_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
