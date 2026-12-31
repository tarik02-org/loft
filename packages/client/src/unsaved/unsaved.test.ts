import { waitUntil } from "@loft/domain/testing/waiting";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { makeUnsaved } from "#/unsaved/unsaved.ts";
import type { Unsaved } from "#/unsaved/unsaved.ts";

/** A field in which somebody has typed. */
const typedIn = (name: string, more: Partial<Unsaved> = {}) => {
  const done: Array<string> = [];
  const one: Unsaved = {
    name,
    isUnsaved: () => done.length === 0,
    canBeSaved: () => true,
    save: () => {
      done.push("saved");
      return Promise.resolve(true);
    },
    discard: () => {
      done.push("discarded");
    },
    ...more,
  };
  return { one, done };
};
/** Somebody who goes somewhere. */
const goer = () => {
  const came: Array<string> = [];
  return { came, go: () => void came.push("went"), stay: () => void came.push("stayed") };
};

it("lets everybody go who has typed nothing, or has just saved it", () => {
  const unsaved = makeUnsaved();
  const { came, go, stay } = goer();
  unsaved.leave({ go, stay });
  const { one } = typedIn("Name", { isUnsaved: () => false });
  unsaved.hold(one);
  unsaved.leave({ go, stay });
  expect(came).toEqual(["went", "went"]);
  expect(unsaved.isAny()).toBe(false);
});

it("asks for all that would be lost, and does what the person says", () => {
  const unsaved = makeUnsaved();
  const { came, go, stay } = goer();
  const [name, about] = [typedIn("Name"), typedIn("About")];
  unsaved.hold(name.one);
  unsaved.hold(about.one);
  unsaved.leave({ go, stay });
  const question = () => unsaved.store.getState().question;
  expect(question()).toMatchObject({ names: ["Name", "About"], canBeSaved: true, isSaving: false });
  expect(came).toEqual([]);
  question()?.stay();
  expect([question(), came]).toEqual([undefined, ["stayed"]]);
  unsaved.leave({ go, stay });
  question()?.discard();
  expect([question(), came]).toEqual([undefined, ["stayed", "went"]]);
  expect([name.done, about.done]).toEqual([["discarded"], ["discarded"]]);
  expect(unsaved.isAny()).toBe(false);
});

it.effect("goes once all is saved, and stays where something was not", () =>
  Effect.gen(function* () {
    const unsaved = makeUnsaved();
    const { came, go, stay } = goer();
    const saving = Promise.withResolvers<boolean>();
    const { one } = typedIn("Name", { save: () => saving.promise });
    unsaved.hold(one);
    unsaved.leave({ go, stay });
    unsaved.store.getState().question?.save();
    expect(unsaved.store.getState().question).toMatchObject({ isSaving: true });
    // Whoever presses Back again meanwhile is asked nothing else.
    unsaved.leave({ go, stay });
    expect(came).toEqual(["stayed"]);
    saving.resolve(false);
    yield* Effect.sync(() => came.length).pipe(waitUntil("an end", (count) => count === 2));
    expect(came).toEqual(["stayed", "stayed"]);
    const other = typedIn("About");
    const saved = makeUnsaved();
    saved.hold(other.one);
    saved.leave({ go, stay });
    saved.store.getState().question?.save();
    yield* Effect.sync(() => came.length).pipe(waitUntil("the way", (count) => count === 3));
    expect([came.at(-1), other.done]).toEqual(["went", ["saved"]]);
  }),
);

it("asks only for what is left, and with the page for what stays wherever one goes", () => {
  const unsaved = makeUnsaved();
  const { came, go, stay } = goer();
  const [page, dialog, frame] = [typedIn("Page"), typedIn("Dialog"), typedIn("Frame", { isLostWithPage: true })];
  const letGo = [page, dialog, frame].map(({ one }) => unsaved.hold(one));
  unsaved.leave({ go, stay, from: new Set([dialog.one]) });
  expect(unsaved.store.getState().question?.names).toEqual(["Dialog"]);
  unsaved.store.getState().question?.stay();
  letGo[0]?.();
  letGo[1]?.();
  unsaved.leave({ go, stay });
  expect(came).toEqual(["stayed", "went"]);
  expect(unsaved.isAny()).toBe(true);
});
