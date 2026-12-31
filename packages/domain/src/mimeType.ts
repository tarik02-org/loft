import { IMAGE_TYPES } from "./Attachment.ts";

/** The types a browser or the app itself shows; anything else is only downloaded. */
const TYPES: ReadonlyMap<string, string> = new Map([
  ...IMAGE_TYPES,
  ["svg", "image/svg+xml"],
  ["pdf", "application/pdf"],
  ["json", "application/json"],
  ["html", "text/html"],
  ["csv", "text/csv"],
  ["md", "text/markdown"],
  ["txt", "text/plain"],
  ["log", "text/plain"],
]);

export const mimeTypeOf = (name: string): string =>
  TYPES.get(name.split(".").at(-1)?.toLowerCase() ?? "") ?? "application/octet-stream";

/** With its dot; nothing for a type that is not known here. */
export const extensionOf = (mimeType: string): string => {
  const found = [...TYPES].find(([, type]) => type === mimeType)?.[0];
  return found === undefined ? "" : `.${found}`;
};
