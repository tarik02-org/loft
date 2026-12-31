import type { Thing } from "@loft/domain/Permission";
import { PolicyId } from "@loft/domain/Policy";
import type { Policy } from "@loft/domain/Policy";
import { ZoneId } from "@loft/domain/Zone";
import { expect, it } from "vite-plus/test";

import { sayingEverywhere, wordEverywhere } from "#/settings/everywhere.ts";

const of = (tool: string): Thing => ({ _tag: "Tool", tool: `ssh/${tool}`, group: "Production" });
const [run, write, upload] = [of("run"), of("write"), of("upload")];
const policy = (name: string, more: Partial<Policy> = {}): Policy => ({
  id: PolicyId.make(name),
  name,
  lines: [],
  holds: [{ _tag: "Everywhere" }],
  ...more,
});
const inZone = { holds: [{ _tag: "Zone", zoneId: ZoneId.make("home") }] } as const;

it("knows the strictest word that holds everywhere, and none of a zone", () => {
  const all = [
    policy("night", { lines: [{ thing: write, word: "ask" }] }),
    policy("day", { lines: [{ thing: upload, word: "never" }] }),
    policy("home", { ...inZone, lines: [{ thing: run, word: "never" }] }),
  ];
  expect(wordEverywhere(all, [write, upload])).toBe("never");
  expect(wordEverywhere(all, [run])).toBeUndefined();
});

it("makes a policy for the first lines, under a name that is free", () => {
  const said = [
    { things: [run], word: "never" },
    { things: [write, upload], word: undefined },
  ] as const;
  const wanted = { lines: [{ thing: run, word: "never" }], holds: [{ _tag: "Everywhere" }] };
  expect(sayingEverywhere([], "SSH hosts", said)).toEqual([
    { policy: undefined, wanted: { ...wanted, name: "SSH hosts" } },
  ]);
  const [{ wanted: other } = { wanted: undefined }] = sayingEverywhere(
    [policy("SSH hosts", inZone)],
    "SSH hosts",
    said,
  );
  expect(other?.name).not.toBe("SSH hosts");
});

it("changes a line where it stands, adds others to its own policy, and leaves all else", () => {
  const night = policy("night", { lines: [{ thing: run, word: "ask" }] });
  const own = policy("SSH hosts", { lines: [{ thing: write, word: "ask" }] });
  const day = policy("day", { lines: [{ thing: run, word: "never" }] });
  const saved = sayingEverywhere([night, own, day], "SSH hosts", [
    { things: [run], word: "always" },
    { things: [upload], word: "never" },
  ]);
  expect(saved.map((one) => [one.policy?.name, one.wanted?.lines])).toEqual([
    ["night", [{ thing: run, word: "always" }]],
    [
      "SSH hosts",
      [
        { thing: write, word: "ask" },
        { thing: upload, word: "never" },
      ],
    ],
    ["day", []],
  ]);
});

it("takes its own policy away with the last line, and says nothing where nothing changes", () => {
  const own = policy("SSH hosts", { lines: [{ thing: run, word: "never" }] });
  expect(sayingEverywhere([own], "SSH hosts", [{ things: [run], word: undefined }])).toEqual([
    { policy: own, wanted: undefined },
  ]);
  expect(sayingEverywhere([own], "SSH hosts", [{ things: [run], word: "never" }])).toEqual([]);
});
