import { STATUSES } from "@loft/plugin/statuses";

/** What the server's half tells of, and so the second word of the keys by which the app keeps it. */
export const TOPICS = { servers: "servers", statuses: STATUSES } as const;
