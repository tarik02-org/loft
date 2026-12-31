import { draw, typeInto } from "./draw.ts";

import { CredentialRef } from "@loft/domain/Credential";
import { waitUntil } from "@loft/domain/testing/waiting";
import type { LoginHere } from "@loft/plugin-aperture/Browser";
import { LoginList } from "@loft/plugin-aperture/web/LoginList";
import { Tips } from "@loft/ui/Tip";
import * as Effect from "effect/Effect";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";

const login = (ref: string, username: string | null, more: Partial<LoginHere> = {}): LoginHere => ({
  ref: CredentialRef.make(ref),
  username,
  hasPasskey: false,
  hasCode: false,
  ...more,
});
const people = ["ada", "bo", "cleo", "dan", "eve", "finn"];
const many = people.map((name, index) => login(`bitwarden/tide-example-${index + 1}`, `${name}@tide.example`));

function openList(logins: ReadonlyArray<LoginHere>, filling?: CredentialRef) {
  const filled: Array<string> = [];
  const { place } = draw(
    <Tips>
      <LoginList logins={logins} filling={filling} problem={undefined} onFill={(ref) => filled.push(ref)} />
    </Tips>,
  );
  const field = place.querySelector("input");
  if (field === null) {
    throw new Error("There is no field");
  }
  const rows = () => [...place.querySelectorAll("[role=option]")];
  const enterChooses = (words: string) =>
    Effect.runPromise(
      Effect.sync(() => document.getElementById(field.getAttribute("aria-activedescendant") ?? "")?.textContent).pipe(
        waitUntil(`Enter to choose ${words}`, (text) => text?.includes(words) === true),
      ),
    );
  return {
    filled,
    field,
    rows,
    enterChooses,
    press: (key: string) => {
      flushSync(() => {
        field.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
      });
    },
  };
}

it("says who a login is of before what it is called, and what it has", () => {
  const { rows } = openList([
    login("bitwarden/id-tide-example-5", "mira@tide.example", { hasPasskey: true }),
    login("bitwarden/id-tide-example-6", null, { hasCode: true }),
  ]);
  const [mira, unknown] = rows();
  // Where all are in one place, nobody has to be told which.
  expect(mira?.textContent).toBe("mira@tide.exampleid-tide-example-5");
  expect(mira?.querySelector("[aria-label='Has a passkey']")).not.toBeNull();
  expect(mira?.querySelector("[aria-label='Has codes']")).toBeNull();
  expect(unknown?.textContent).toBe("id-tide-example-6");
  expect(unknown?.querySelector("[aria-label='Has codes']")).not.toBeNull();
});

it("says where logins are kept if that is not one place", () => {
  const { rows } = openList([login("loft/tide", "mira"), login("bitwarden/tide", "mira")]);
  expect(rows().map((row) => row.textContent)).toEqual(["miratide", "mirabitwarden/tide"]);
});

it("fills in with the arrows and Enter, also where there is nothing to search", async () => {
  const { filled, press, enterChooses } = openList(many.slice(0, 3));
  await enterChooses("ada");
  press("ArrowDown");
  await enterChooses("bo@");
  press("Enter");
  expect(filled).toEqual(["bitwarden/tide-example-2"]);
});

it("finds one of many by its user name and by what it is called", async () => {
  const { field, rows, filled, press, enterChooses } = openList(many);
  flushSync(() => {
    typeInto(field, "cle");
  });
  expect(rows().map((row) => row.textContent)).toEqual(["cleo@tide.exampletide-example-3"]);
  await enterChooses("cleo");
  press("Enter");
  expect(filled).toEqual(["bitwarden/tide-example-3"]);
  flushSync(() => {
    typeInto(field, "example-5");
  });
  expect(rows().map((row) => row.textContent)).toEqual(["eve@tide.exampletide-example-5"]);
});

it("fills in one at a time", async () => {
  const [first] = many;
  const { filled, press, enterChooses } = openList(many, first?.ref);
  await enterChooses("ada");
  press("ArrowDown");
  await enterChooses("bo@");
  press("Enter");
  expect(filled).toEqual([]);
});
