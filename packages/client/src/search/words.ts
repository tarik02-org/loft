import type { Speaker } from "@loft/domain/Speaker";

/** Who said something that was found. */
export const SPEAKERS: Readonly<Record<Speaker, string>> = {
  person: "You",
  agent: "Agent",
  otherAgent: "Other agent",
  automation: "Automation",
  outside: "Program",
  tool: "Call",
  plugin: "Notice",
};

interface Option<Value> {
  readonly value: Value | null;
  readonly label: string;
}
/** By whom, to choose from. */
export const WHO: ReadonlyArray<Option<Speaker>> = [
  { value: null, label: "Anyone" },
  { value: "person", label: "You" },
  { value: "agent", label: "Agents" },
  { value: "otherAgent", label: "Other agents" },
  { value: "automation", label: "Automations" },
  { value: "outside", label: "Programs" },
  { value: "tool", label: "Calls" },
  { value: "plugin", label: "From outside" },
];
export const SETTLED_OR_NOT: ReadonlyArray<Option<boolean>> = [
  { value: null, label: "All threads" },
  { value: false, label: "Not settled" },
  { value: true, label: "Settled" },
];
