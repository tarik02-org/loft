import { GlobalRegistrator } from "@happy-dom/global-registrator";
import * as JsonText from "@loft/utils/JsonText";
import { afterAll, expect, it } from "vite-plus/test";

import type { FieldsInput, FieldsSeen } from "../fields.ts";
import { loginFields } from "./loginFields.ts";

const ORIGIN = "https://shop.example";
GlobalRegistrator.register({ url: `${ORIGIN}/login` });
// Other files have the process after this one.
afterAll(() => GlobalRegistrator.unregister());
// Nothing is laid out here. What is hidden says so.
Element.prototype.getBoundingClientRect = function sized() {
  return this.closest("[hidden]") === null ? new DOMRect(0, 0, 100, 20) : new DOMRect();
};
Element.prototype.checkVisibility = () => true;

/** Runs its text, as a browser does, which has nothing else of Loft. */
const run = (input: FieldsInput = {}): FieldsSeen =>
  window.eval(`(${String(loginFields)})(document.documentElement, ${JsonText.of({ ...input })})`);
const LOGIN = { origin: ORIGIN, username: "mira@tide.example", password: "tide" };
const fill = (more: Partial<NonNullable<FieldsInput["filling"]>> = {}) => run({ filling: { ...LOGIN, ...more } });
const show = (html: string) => {
  document.body.innerHTML = html;
};
const valueOf = (name: string) => document.querySelector<HTMLInputElement>(`[name=${name}]`)?.value;

it("fills in the form to sign in, and leaves those beside it and its button alone", () => {
  show(`
    <form><input type="email" name="newsletter" /></form>
    <form><input name="mail" /><input type="password" name="new" /><input type="password" name="repeat" /></form>
    <form><input name="login" /><input type="password" name="secret" /><button>Sign in</button></form>`);
  let sent = 0;
  document.body.addEventListener("click", () => {
    sent += 1;
  });
  expect(run()).toMatchObject({ username: true, password: true, code: false });
  const told: Array<string> = [];
  document.body.addEventListener("input", ({ target }) => {
    told.push(target instanceof HTMLInputElement ? target.name : "");
  });
  expect(fill()).toMatchObject({ username: true, password: true });
  expect(["newsletter", "mail", "new", "login", "secret"].map(valueOf)).toEqual(["", "", "", LOGIN.username, "tide"]);
  // Frameworks go by these.
  expect(told).toEqual(["login", "secret"]);
  expect(sent).toBe(0);
});

it("finds the name of a page that asks for the password only later, whatever its language", () => {
  show(`
    <button type="button">Продовжити через Google</button>
    <form><label for="a">Електронна пошта чи телефон</label>
      <input id="a" name="username" autocomplete="username" /><button>Продовжити</button></form>`);
  expect(fill()).toMatchObject({ username: true, password: false });
  expect(valueOf("username")).toBe(LOGIN.username);
  show(`<form><label for="p">Пароль</label><input id="p" type="password" name="password" /></form>`);
  expect(fill()).toMatchObject({ username: false, password: true });
  expect(valueOf("password")).toBe("tide");
});

it("puts a code into its field, or into a box for each digit", () => {
  show(`<input name="otp" /><input name="town" />`);
  expect(run()).toMatchObject({ username: false, code: true, fields: ["otp", "town"] });
  expect(fill({ code: "482107" })).toMatchObject({ username: false, password: false, code: true });
  expect([valueOf("otp"), valueOf("town")]).toEqual(["482107", ""]);
  show(
    Array.from({ length: 6 }, (_, at) => `<input maxlength="1" name="otp${at}" autocomplete="one-time-code" />`).join(
      "",
    ),
  );
  fill({ code: "482107" });
  expect(Array.from({ length: 6 }, (_, at) => valueOf(`otp${at}`)).join("")).toBe("482107");
});

it("takes no search, nothing hidden and nothing of another site", () => {
  show(
    `<input type="search" name="q" /><input name="user-search" /><div hidden><input type="password" name="p" /></div>`,
  );
  expect(run()).toMatchObject({ username: false, password: false, code: false });
  show(`<form><input name="login" /><input type="password" name="secret" /></form>`);
  expect(fill({ origin: "https://other.example" })).toMatchObject({ username: false, password: false });
  expect(valueOf("secret")).toBe("");
});

const passwordsOf = (...names: ReadonlyArray<string>) =>
  `<form>${names.map((name) => `<input type="password" name="${name}" maxlength="${name.length + 20}" />`).join("")}</form>`;
const values = () => [...document.querySelectorAll("input")].map(({ value }) => value);

it("tells the password that there is from a new one, by words or by their order", () => {
  const cases: ReadonlyArray<readonly [ReadonlyArray<string>, ReadonlyArray<string>]> = [
    [
      ["current", "new", "repeat"],
      ["old", "tide", "tide"],
    ],
    [
      ["a", "b", "c"],
      ["old", "tide", "tide"],
    ],
    [
      ["password", "new"],
      ["old", "tide"],
    ],
    [
      ["password", "confirm"],
      ["tide", "tide"],
    ],
    [["new"], ["tide"]],
    [["password"], ["tide"]],
  ];
  for (const [names, expected] of cases) {
    show(passwordsOf(...names));
    fill({ before: "old" });
    expect([names, values()]).toEqual([names, expected]);
  }
  // Nobody has made a new one.
  show(passwordsOf("current", "new"));
  expect(run().longest).toBe(23);
  fill();
  expect(values()).toEqual(["tide", ""]);
});
