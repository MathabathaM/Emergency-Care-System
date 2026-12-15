import { canTransition } from "./lifecycle";

describe("emergency case lifecycle", () => {
  it("allows only the next operational step", () => {
    expect(canTransition("RECEIVED", "TRIAGED")).toBe(true);
    expect(canTransition("TRIAGED", "ASSIGNED")).toBe(true);
    expect(canTransition("AT_HOSPITAL", "HANDOVER_ACCEPTED")).toBe(true);
  });
  it("rejects skipped and terminal-state transitions", () => {
    expect(canTransition("RECEIVED", "AT_SCENE")).toBe(false);
    expect(canTransition("CLOSED", "ASSIGNED")).toBe(false);
    expect(canTransition("UNKNOWN", "TRIAGED")).toBe(false);
  });
});
