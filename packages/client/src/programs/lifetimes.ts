export const LIFETIMES = [
  { id: "30", name: "30 days" },
  { id: "90", name: "90 days" },
  { id: "365", name: "A year" },
  { id: "never", name: "Does not expire" },
] as const;
export type Lifetime = (typeof LIFETIMES)[number];
