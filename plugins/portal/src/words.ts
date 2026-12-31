import type { Audience, Lasting } from "./Portal.ts";

/** Who may see one, for the person who opens it. */
export const AUDIENCES: Readonly<Record<Audience, string>> = {
  me: "Only you",
  link: "Whoever has the link",
  everybody: "Everybody",
};

export const LASTINGS: Readonly<Record<Lasting, string>> = {
  hour: "An hour",
  day: "A day",
  week: "A week",
  closed: "Until closed",
};
