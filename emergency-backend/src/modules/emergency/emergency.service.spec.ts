import { BadRequestException } from "@nestjs/common";
import { EmergencyService } from "./emergency.service";

const request = {
  callbackNumber: "0821234567",
  symptoms: ["Major injury"],
  latitude: -26.2,
  longitude: 28.0,
  accuracyMeters: 20,
  address: "Central district",
};
describe("EmergencyService.create", () => {
  function makeService(overrides: any = {}) {
    const db: any = {
      idempotencyRecord: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
      },
      emergencyCase: { findUnique: jest.fn(), create: jest.fn() },
      user: { findFirst: jest.fn().mockResolvedValue({ id: "owner-1" }) },
      $transaction: jest.fn(async (fn: any) => fn(db)),
      caseSequence: { upsert: jest.fn().mockResolvedValue({ value: 42 }) },
      auditRecord: { create: jest.fn() },
      ...overrides,
    };
    return {
      sut: new EmergencyService(db, { publishCaseChanged: jest.fn() } as any),
      db,
    };
  }
  it("requires a retry key so repeated requests cannot create duplicate cases", async () => {
    const { sut } = makeService();
    await expect(sut.create(request)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
  it("returns the original case for a repeated idempotency key", async () => {
    const original = { id: "case-1", caseNumber: "EC-2026-000041" };
    const { sut, db } = makeService({
      idempotencyRecord: {
        findUnique: jest.fn().mockResolvedValue({ resourceId: "case-1" }),
      },
      emergencyCase: { findUnique: jest.fn().mockResolvedValue(original) },
    });
    await expect(sut.create(request, "same-request")).resolves.toEqual(
      original,
    );
    expect(db.$transaction).not.toHaveBeenCalled();
  });
  it("accepts a request without a patient account or profile", async () => {
    const created = { id: "case-2", caseNumber: "EC-2026-000042" };
    const { sut, db } = makeService({
      emergencyCase: {
        findUnique: jest.fn(),
        create: jest.fn().mockResolvedValue(created),
      },
    });
    await expect(sut.create(request, "new-request")).resolves.toEqual(created);
    expect(db.user.findFirst).toHaveBeenCalledWith({
      where: { role: "CALL_HANDLER", active: true },
    });
    expect(db.emergencyCase.create).toHaveBeenCalled();
  });
});
