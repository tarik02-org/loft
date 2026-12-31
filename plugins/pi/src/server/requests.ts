import type { SubmissionRecord } from "@earendil-works/pi-durable";

// Pi takes a message once for each request ID, also where it has withdrawn it as the agent was stopped. So one that comes
// again after that has a number behind Loft's ID of it.

const AGAIN = "~";

/** The ID by which Pi is asked for a message, the `nth` time after it has given it back. */
export const requestOf = (messageId: string, nth: number): string =>
  nth === 0 ? messageId : `${messageId}${AGAIN}${nth}`;
/** Loft's ID of it. */
export const messageOf = (requestId: string): string => requestId.split(AGAIN)[0] ?? requestId;

/** Whether Pi had it in its queue, and withdrew it before its agent read it. */
export const isGivenBack = ({ status, entry }: Pick<SubmissionRecord, "status" | "entry">): boolean =>
  status === "unanswered" && entry === undefined;
