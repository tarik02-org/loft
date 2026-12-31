import type { EnvironmentId } from "@loft/domain/Environment";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { HarnessStore } from "./HarnessStore.ts";
import type { StoredHarness } from "./HarnessStore.ts";
import type { ProviderRows } from "./ProviderStoreTest.ts";

/** What the table has, beside those of providers. It outlives a server. */
export interface HarnessRows extends Pick<ProviderRows, "marks"> {
  readonly harnesses: Map<string, StoredHarness>;
  /** Those that there are: it has none of any other. */
  readonly environments: Pick<ReadonlySet<EnvironmentId>, "has">;
}

/** `HarnessStore` in memory. That an environment goes is for the test to write: a harness has `null` then. */
export const harnessStoreTest = ({ harnesses, environments, marks }: HarnessRows) => {
  const list = Effect.sync(() => [...harnesses.values()].toSorted((one, other) => (one.name < other.name ? -1 : 1)));
  return Layer.succeed(HarnessStore, {
    all: list,
    list,
    has: (name) => Effect.sync(() => harnesses.has(name)),
    save: (harness) =>
      Effect.suspend(() => {
        if (harness.environmentId !== null && !environments.has(harness.environmentId)) {
          return Effect.die(new Error("There is no such environment"));
        }
        const { name, environmentId, folder, repository } = harness;
        const before = harnesses.get(name);
        const isThere =
          before?.environmentId === environmentId &&
          before.folder === folder &&
          before.repository?.address === repository?.address &&
          before.repository?.file === repository?.file;
        const chosen = isThere ? before.chosen : harness.chosen;
        harnesses.set(name, { ...harness, state: null, models: before?.models ?? [], chosen });
        return Effect.void;
      }),
    say: ({ name, environmentId, folder, program }, said) =>
      Effect.sync(() => {
        const one = harnesses.get(name);
        if (one?.environmentId === environmentId && one.folder === folder && one.program === program) {
          harnesses.set(name, { ...one, ...said });
        }
      }),
    choose: ({ name, environmentId, folder }, version) =>
      Effect.sync(() => {
        const one = harnesses.get(name);
        if (one?.environmentId === environmentId && one.folder === folder && one.program === null) {
          harnesses.set(name, { ...one, chosen: version });
        }
      }),
    remove: (name) =>
      Effect.sync(() => {
        if (harnesses.delete(name)) {
          marks.delete(name);
        }
      }),
  });
};
