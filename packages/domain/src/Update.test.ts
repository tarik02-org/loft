import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import { autoUpdateAt, UpdateSettings, usualSource } from "./Update.ts";

const valid = Schema.is(UpdateSettings);
const release = { publishedAt: "2026-03-07T18:00:00Z" };
const id = "plugins/tides";

it("counts whole days from publication, not discovery, and never lifts a manual pin", () => {
  const settings = {
    minimumReleaseAgeDays: 5,
    exceptions: { [id]: 1, "skills/tides": "manual", "loft/loft": "immediate" },
  } as const;
  expect(autoUpdateAt(undefined, id, release)).toBe(Date.parse("2026-03-10T18:00:00Z"));
  expect(autoUpdateAt(settings, "plugins/other", release)).toBe(Date.parse("2026-03-12T18:00:00Z"));
  expect(autoUpdateAt(settings, id, release)).toBe(Date.parse("2026-03-08T18:00:00Z"));
  expect(autoUpdateAt(settings, "loft/loft", release)).toBe(0);
  expect(autoUpdateAt(settings, "skills/tides", { security: true })).toBeNull();
  expect(autoUpdateAt(settings, id, { ...release, security: true })).toBe(0);
  expect(autoUpdateAt({ minimumReleaseAgeDays: 0 }, id, release)).toBe(0);
  expect(autoUpdateAt(undefined, id, undefined)).toBe(0);
  expect(autoUpdateAt(undefined, id, { publishedAt: "unknown" })).toBe(0);
});

it.each([
  ["0.1.0-edge.20270102.c0ffee1", "Edge"],
  ["0.1.0-nightly.20270102.c0ffee1", "Nightly"],
  ["0.1.0", "Stable"],
])("has %s follow the channel that it is from", (version, channel) => {
  expect(usualSource(version)).toEqual({ _tag: channel });
});

const asBeforeEdge = Schema.decodeUnknownSync(
  Schema.Struct({ from: Schema.Struct({ _tag: Schema.Literals(["Stable", "Nightly"]) }) }),
);
const readUpdates = Schema.decodeSync(UpdateSettings);
const writeUpdates = Schema.encodeSync(UpdateSettings);

it.each(["Stable", "Nightly", "Edge"] as const)(
  "reads %s as it was written, and a Loft from before Edge can too",
  (_tag) => {
    const written = writeUpdates({ from: { _tag } });

    expect(readUpdates(written)).toEqual({ from: { _tag } });
    expect(asBeforeEdge(written)).toEqual({ from: { _tag: _tag === "Edge" ? "Nightly" : _tag } });
  },
);

it("rejects negative or fractional days", () => {
  expect(valid({ minimumReleaseAgeDays: -1 })).toBe(false);
  expect(valid({ exceptions: { [id]: 1.5 } })).toBe(false);
});
