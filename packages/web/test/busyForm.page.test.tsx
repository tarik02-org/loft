import { draw, typeInto } from "./draw.ts";

import { waitUntil } from "@loft/domain/testing/waiting";
import { ConfirmDialog, FormDialog } from "@loft/ui/dialogs";
import { Field } from "@loft/ui/fields";
import { Tips } from "@loft/ui/Tip";
import { Problem } from "@loft/ui/notes";
import { Toasts } from "@loft/ui/toasts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as Effect from "effect/Effect";
import { useState } from "react";
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";

const show = (children: ReactNode) =>
  draw(
    <QueryClientProvider client={new QueryClient()}>
      <Tips>{children}</Tips>
    </QueryClientProvider>,
  );
const until = (what: string, is: () => boolean) =>
  Effect.runPromise(Effect.sync(is).pipe(waitUntil(what, (found) => found)));
const button = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("[role=dialog] button")].find(
    ({ textContent }) => textContent === name,
  );
const field = () => document.querySelector<HTMLInputElement>("[role=dialog] input[name=name]");
const page = () => document.querySelector("main")?.innerHTML;
/** Also by the fieldset that it is in, which the page of tests does not go by itself. */
const isDisabled = (one: Element | null | undefined) =>
  one?.hasAttribute("disabled") === true || one?.closest("fieldset")?.hasAttribute("disabled") === true;
const press = (name: string) => {
  flushSync(() => {
    button(name)?.click();
  });
};

it("shows on its button that a form is on its way, takes nothing else, and has what was typed if it fails", async () => {
  const sent = Array<PromiseWithResolvers<undefined>>();
  const closed = Array<string>();
  show(
    <FormDialog
      title="New token"
      onClose={() => closed.push("closed")}
      onSubmit={() => {
        const saved = Promise.withResolvers<undefined>();
        sent.push(saved);
        return saved.promise;
      }}
    >
      <Field label="Name" name="name" />
      <button type="button">Beside</button>
    </FormDialog>,
  );
  await until("the form", () => field() !== null);
  flushSync(() => {
    const there = field();
    if (there !== null) {
      there.focus();
      typeInto(there, "deploys");
      there.form?.requestSubmit();
      there.form?.requestSubmit();
    }
  });
  await until("the button to say so", () => button("Save")?.getAttribute("aria-busy") === "true");
  await until("the rest to take nothing", () => isDisabled(field()));
  expect(button("Save")?.querySelector("[role=status]")).not.toBeNull();
  expect([field(), button("Beside"), button("Save")].map(isDisabled)).toEqual([true, true, true]);
  expect(isDisabled(button("Cancel"))).toBe(false);

  sent[0]?.reject(new Error("There is one of this name"));
  await until("why not", () => document.body.textContent.includes("There is one of this name"));
  await until("the form to be open again", () => !isDisabled(field()));
  expect(field()?.value).toBe("deploys");
  await until("the person to be where they were", () => document.activeElement === field());
  expect([sent.length, closed]).toEqual([1, []]);

  press("Save");
  await until("the second try", () => sent.length === 2);
  sent[1]?.resolve(undefined);
  await until("the end of it", () => closed.length === 1);
});

it("shows the same where something is only confirmed", async () => {
  show(
    <ConfirmDialog
      title="Remove it?"
      description=""
      action="Remove"
      onConfirm={() => Effect.runPromise(Effect.never)}
      onClose={() => undefined}
    />,
  );
  await until("the dialog", () => button("Remove") !== undefined);
  press("Remove");
  await until("the button to say so", () => button("Remove")?.getAttribute("aria-busy") === "true");
  expect(isDisabled(button("Cancel"))).toBe(false);
});

it("says over the page what was not done, for as long as that is so, and adds nothing to the page", async () => {
  let fail: ((problem: Error | null) => void) | undefined;
  const Page = () => {
    const [problem, setProblem] = useState<Error | null>(null);
    fail = setProblem;
    return (
      <main>
        <Problem error={problem} />
        <h1>Panels</h1>
      </main>
    );
  };
  show(
    <>
      <Page />
      <Toasts />
    </>,
  );
  const before = page();
  flushSync(() => fail?.(new Error("Not saved: the server is away")));
  await until("why", () => document.body.textContent.includes("Not saved: the server is away"));
  expect(page()).toBe(before);
  flushSync(() => fail?.(null));
  await until("the end of it", () => !document.body.textContent.includes("Not saved: the server is away"));
});
