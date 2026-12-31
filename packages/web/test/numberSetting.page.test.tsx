import { draw, typeInto } from "./draw.ts";

import { waitUntil } from "@loft/domain/testing/waiting";
import { DialogPresence, FormDialog } from "@loft/ui/dialogs";
import { Tips } from "@loft/ui/Tip";
import { QueryClientProvider } from "@tanstack/react-query";
import * as Effect from "effect/Effect";
import { useState } from "react";
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { beforeAll, expect, it } from "vite-plus/test";

import { queryClient, setSignedIn } from "@loft/client/connection/client";
import { NumberSetting } from "@loft/ui/NumberSetting";
import { PLACE } from "../src/components/settings/SettingsFields.tsx";

beforeAll(() => {
  // Or the page would look for a server.
  setSignedIn(false);
});
/** Draws it, and answers with the number field once that is there. */
async function show(children: ReactNode): Promise<HTMLInputElement> {
  draw(
    <QueryClientProvider client={queryClient}>
      <Tips>{children}</Tips>
    </QueryClientProvider>,
  );
  return await Effect.runPromise(
    Effect.sync(() => document.querySelector<HTMLInputElement>("input[type=number]")).pipe(
      waitUntil("the number field", (found) => found !== null),
    ),
  );
}

function type(field: HTMLInputElement, text: string): void {
  flushSync(() => {
    field.focus();
    typeInto(field, text);
  });
}

it("sends a number with its form that was typed last, with the focus still in it", async () => {
  const sent: Array<number | undefined> = [];
  const Form = () => {
    const [days, setDays] = useState<number>();
    return (
      <FormDialog
        title="Zone"
        onClose={() => undefined}
        onSubmit={() => {
          sent.push(days);
          return Promise.resolve();
        }}
      >
        <NumberSetting part={PLACE.settle} said={days} above={undefined} usual={14} min={0} max={365} onSay={setDays} />
      </FormDialog>
    );
  };
  const field = await show(
    <DialogPresence>
      <Form />
    </DialogPresence>,
  );
  expect(field.value).toBe("14");
  type(field, "30");
  // What a browser does with Enter in a field: it sends the form, and the field is not left.
  flushSync(() => {
    field.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  await Effect.runPromise(Effect.sync(() => sent.length).pipe(waitUntil("the form", (count) => count > 0)));
  expect(sent).toEqual([30]);
});

/** One that is kept as soon as it is told, and what was told of it. */
async function showKept() {
  const told: Array<number | undefined> = [];
  let say: ((days: number | undefined) => void) | undefined;
  const Kept = () => {
    const [days, setDays] = useState<number>();
    say = setDays;
    return (
      <NumberSetting
        isKept
        part={PLACE.settle}
        said={days}
        above={undefined}
        usual={14}
        min={0}
        max={365}
        onSay={(next) => {
          told.push(next);
          setDays(next);
        }}
      />
    );
  };
  const field = await show(<Kept />);
  /** As somewhere else says it, or a reset. */
  const change = (days: number | undefined) => {
    flushSync(() => {
      say?.(days);
    });
  };
  return { field, told, change };
}
const press = (field: HTMLInputElement) => {
  flushSync(() => {
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
};
const leave = (field: HTMLInputElement) => {
  flushSync(() => {
    field.blur();
  });
};

it("tells a number that is kept at once only when somebody is done with it, and once", async () => {
  const { field, told } = await showKept();
  type(field, "3");
  type(field, "30");
  expect(told).toEqual([]);
  press(field);
  leave(field);
  expect(told).toEqual([30]);
  type(field, "31");
  leave(field);
  expect(told).toEqual([30, 31]);
});

it("says why a number is not taken, and takes the next one that fits", async () => {
  const { field, told } = await showKept();
  type(field, "9000");
  leave(field);
  expect(told).toEqual([]);
  expect(field.getAttribute("aria-invalid")).toBe("true");
  type(field, "90");
  leave(field);
  expect(told).toEqual([90]);
  expect(field.getAttribute("aria-invalid")).not.toBe("true");
});

it("shows what was there before, and not what was typed over it, after a reset", async () => {
  const { field, told, change } = await showKept();
  type(field, "30");
  press(field);
  expect(field.value).toBe("30");
  change(undefined);
  expect(field.value).toBe("14");
  leave(field);
  expect(told).toEqual([30]);
});
