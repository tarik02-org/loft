import { expect, it } from "@effect/vitest";

import { isNewer } from "./isNewer.ts";

it.each([
  ["1.10.0", "1.9.0", true],
  ["1.9.0", "1.10.0", false],
  ["1.0.0", "1.0.0", false],
  // The release comes after its nightlies, and they after the release before.
  ["0.2.0", "0.2.0-nightly.20261226.c0ffee1", true],
  ["0.2.0-nightly.20261226.c0ffee1", "0.1.0", true],
  ["0.2.0-nightly.20261227.0123456", "0.2.0-nightly.20261226.c0ffee1", true],
  ["0.2.0-nightly.20261226.ffffff1", "0.2.0-nightly.20261226.c0ffee1", false],
  // An Edge build and a nightly are of the same commits.
  ["0.2.0-edge.20261227.0123456", "0.2.0-nightly.20261226.c0ffee1", true],
  ["0.2.0-nightly.20261227.0123456", "0.2.0-edge.20261226.c0ffee1", true],
  ["0.2.0-nightly.20261226.0123456", "0.2.0-edge.20261226.c0ffee1", false],
  // As `PluginVersion` lets through, and what is no version by the rules.
  ["2.0.0-01", "1.0.0", false],
])("whether %s is newer than %s: %s", (version, than, is) => {
  expect(isNewer(version, than)).toBe(is);
});
