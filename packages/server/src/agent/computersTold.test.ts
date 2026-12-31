import { EnvironmentId } from "@loft/domain/Environment";
import { expect, it } from "vite-plus/test";

import { tellComputers } from "./computersTold.ts";

const id = EnvironmentId.make("one");
const STUDIO = { id, name: "studio" };
const told = (folders: Parameters<typeof tellComputers>[1][number]["rules"]) =>
  tellComputers([STUDIO], [{ environmentId: id, rules: folders }])
    .split("\n")
    .at(-1);

it("tells what is read, what is written and what is closed, so that nobody takes that for a fault", () => {
  const folders = [
    { path: "/home/kim", access: "read" },
    { path: "/home/kim/.ssh", access: "none" },
    { path: "/home/kim/work", access: "write" },
  ] as const;
  expect(told({ folders, network: "off", sites: [] })).toBe(
    "- studio: read and write `/home/kim/work`; only read `/home/kim`; no access to `/home/kim/.ssh`",
  );
  expect(told({ folders: [], network: "off", sites: [] })).toBe("- studio: no folder yet");
});

it("tells nothing of a computer that has not said anything, nor of one that is not attached", () => {
  expect(told(null)).toBe("");
  const rules = { folders: [], network: "off", sites: [] } as const;
  expect(tellComputers([], [{ environmentId: id, rules }])).toBe("");
});
