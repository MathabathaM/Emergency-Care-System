export const CASE_TRANSITIONS: Record<string, readonly string[]> = {
  RECEIVED: ["CALLBACK_CONFIRMED", "TRIAGED"],
  CALLBACK_CONFIRMED: ["TRIAGED"],
  TRIAGED: ["ASSIGNED"],
  ASSIGNED: ["ACCEPTED", "TRIAGED"],
  ACCEPTED: ["DEPARTED", "TRIAGED"],
  DEPARTED: ["AT_SCENE"],
  AT_SCENE: ["ASSESSED"],
  ASSESSED: ["TRANSPORTING"],
  TRANSPORTING: ["AT_HOSPITAL"],
  AT_HOSPITAL: ["HANDOVER_ACCEPTED"],
  HANDOVER_ACCEPTED: ["CLOSED"],
  CLOSED: [],
};
export function canTransition(from: string, to: string): boolean {
  return CASE_TRANSITIONS[from]?.includes(to) ?? false;
}
