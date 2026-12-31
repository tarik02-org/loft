import { draw } from "./draw.ts";

import { stays, waitUntil } from "@loft/domain/testing/waiting";
import { ConfirmDialog, DialogPresence, FormDialog } from "@loft/ui/dialogs";
import { Tips } from "@loft/ui/Tip";
import { Toasts } from "@loft/ui/toasts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as Effect from "effect/Effect";
import { useState } from "react";
import type { ReactElement } from "react";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";

type Name = "Pears" | "Plums";
type Show = (name: Name | undefined) => void;

const titles = () => [...document.querySelectorAll("[role=dialog] h2")].map(({ textContent }) => textContent);
const until = (what: string, is: () => boolean) =>
  Effect.runPromise(Effect.sync(is).pipe(waitUntil(what, (found) => found)));

/** A place that shows one dialog at a time, as lists do. */
async function open(dialogOf: (name: Name, onClose: () => void) => ReactElement) {
  let show: Show | undefined;
  const Place = () => {
    const [name, setName] = useState<Name>();
    show = setName;
    return (
      <DialogPresence>
        {name === undefined
          ? undefined
          : dialogOf(name, () => {
              setName(undefined);
            })}
      </DialogPresence>
    );
  };
  draw(
    <QueryClientProvider client={new QueryClient()}>
      <Tips>
        <Place />
        <Toasts />
      </Tips>
    </QueryClientProvider>,
  );
  const go = async (name: Name) => {
    flushSync(() => {
      show?.(undefined);
    });
    flushSync(() => {
      show?.(name);
    });
    await until(name, () => titles().includes(name));
  };
  await go("Pears");
  return { go };
}
const press = (name: string) => {
  const button = [...document.querySelectorAll("button")].find(({ textContent }) => textContent === name);
  expect(button).toBeDefined();
  flushSync(() => {
    button?.click();
  });
};

it("leaves another dialog open when what was saved in one before it is done", async () => {
  const saved = Promise.withResolvers<undefined>();
  const { go } = await open((name, onClose) => (
    <FormDialog title={name} onClose={onClose} onSubmit={() => saved.promise}>
      {null}
    </FormDialog>
  ));
  press("Save");
  await go("Plums");
  saved.resolve(undefined);
  await saved.promise;
  expect(await Effect.runPromise(Effect.sync(titles).pipe(stays((all) => all.join() === "Plums")))).toEqual(["Plums"]);
});

it("says of what failed once its dialog is gone, and leaves the next one as it is", async () => {
  const removed = Promise.withResolvers<undefined>();
  const { go } = await open((name, onClose) => (
    <ConfirmDialog
      title={name}
      description="They are gone then."
      action="Remove"
      onConfirm={() => removed.promise}
      onClose={onClose}
    />
  ));
  press("Remove");
  await go("Plums");
  removed.reject(new Error("They are in use"));
  await until("the reason", () => document.body.textContent.includes("Couldn't finish “Pears”: They are in use"));
  expect(titles()).toEqual(["Plums"]);
});
