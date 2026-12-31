import type { Server } from "./address.ts";

/** An address in brackets has several colons in a row to say something, and no dash. */
const withDashes = (address: string) => address.replaceAll(":", "-");

/** Each server has cookies and all else that a browser keeps to itself. The name is that of a folder. */
export const partitionOf = (server: Server): string =>
  `persist:${server.replace(/\[.*\]/, withDashes).replaceAll(/[^a-z\d.-]+/g, "_")}`;
