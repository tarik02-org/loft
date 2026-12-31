import { expect, it } from "vite-plus/test";

import { chainOf } from "./Permission.ts";
import type { Line, Word } from "./Permission.ts";
import { heardIn, PolicyId, sayingsIn } from "./Policy.ts";
import type { Holding, Policy } from "./Policy.ts";
import { ProjectId } from "./Project.ts";
import { ZoneId } from "./Zone.ts";

const [work, home] = [ZoneId.make("work"), ZoneId.make("home")];
const [harbour, pier] = [ProjectId.make("harbour"), ProjectId.make("pier")];
const writes = (word: Word): Line => ({ thing: { _tag: "Tools", category: "write" }, word });
const policy = (name: string, word: Word, ...holds: ReadonlyArray<Holding>): Policy => ({
  id: PolicyId.make(name),
  name,
  lines: [writes(word)],
  holds,
});
const call = chainOf({ kind: "tool.call", target: "tracker/close" }, { tool: "tracker/close", category: "write" });
const word = (all: ReadonlyArray<Policy>, zoneId: ZoneId | null, ...projectIds: ReadonlyArray<ProjectId>) =>
  heardIn(call, sayingsIn(all, { zoneId, projectIds }))?.word;

it("counts what holds everywhere, then the zone, then each project from the top", () => {
  const all = [
    policy("all", "ask", { _tag: "Everywhere" }),
    policy("zone", "allow", { _tag: "Zone", zoneId: work }),
    policy("inner", "ask", { _tag: "Project", projectId: pier }),
  ];
  expect(word(all, home, harbour)).toBe("ask");
  expect(word(all, work, harbour)).toBe("allow");
  expect(word(all, work, harbour, pier)).toBe("ask");
  // One that holds nowhere says nothing.
  expect(word([policy("nowhere", "never")], work, harbour)).toBe("allow");
});

it("hears nothing of another zone", () => {
  const all = [
    policy("free", "allow", { _tag: "Zone", zoneId: work }),
    policy("strict", "never", { _tag: "Zone", zoneId: home }),
  ];
  expect(word(all, work, harbour)).toBe("allow");
  expect(word(all, home, harbour)).toBe("never");
  // Where nobody is in any, there is what is there for everybody.
  expect(word(all, null)).toBe("allow");
});

const said = (one: Word) => ({ by: { kind: "usual", name: "" }, lines: [writes(one)] }) as const;
it("hears what a thing is by itself before policies, and what is nearer after them", () => {
  const at = sayingsIn([policy("all", "ask", { _tag: "Everywhere" })], { zoneId: null, projectIds: [] });
  expect(heardIn(call, at, { usual: [said("allow")] })?.word).toBe("ask");
  expect(heardIn(call, at, { nearer: [[said("allow")]] })?.word).toBe("allow");
});
