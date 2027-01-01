import { openApp } from "./app.ts";

import { EnvironmentId, EnvironmentName, EnvironmentUnavailable } from "@loft/domain/Environment";
import type { Harness } from "@loft/domain/Harness";
import { HarnessKindId } from "@loft/domain/Harness";
import { ProviderName } from "@loft/domain/Provider";
import { TerminalId } from "@loft/domain/Terminal";
import { NO_ZONE } from "@loft/domain/Zones";
import { flushSync } from "react-dom";
import { expect, it, vi } from "vite-plus/test";

import type * as Dock from "../src/components/dock/TerminalView.tsx";
import { Refused } from "./standInServer.ts";

type Shown = Parameters<typeof Dock.TerminalView>[0];
/** What the page has given to the terminal, which needs a real browser. */
let terminal: Shown | undefined;
vi.mock("../src/components/dock/TerminalView.tsx", () => ({
  TerminalView: (props: Shown) => {
    terminal = props;
    return null;
  },
}));

const HOST = EnvironmentId.make("00000000-0000-4000-8000-00000000000a");
const NAME = ProviderName.make("plan");
const program: Harness = {
  name: NAME,
  kind: HarnessKindId.make("oars"),
  environmentId: HOST,
  folder: "~/plan",
  program: null,
  repository: null,
  state: { _tag: "Ready", version: "2.1.0", plan: null, until: null },
  models: [],
  hasPlugin: true,
};

let isAway = false;
const app = await openApp(["waiting"], (loft) => {
  loft.answer("environments.list", () => [
    {
      id: HOST,
      name: EnvironmentName.make("attic"),
      target: { _tag: "Ssh", host: "attic.test", user: "sam" },
      zones: NO_ZONE,
    },
  ]);
  loft.answer("harnesses.kinds", () => []);
  loft.answer("harnesses.list", () => [program]);
  loft.answer("harnesses.look", () => program);
  loft.answer("harnesses.signIn", () => {
    if (isAway) {
      throw new Refused(
        new EnvironmentUnavailable({ environment: "attic", reason: { _tag: "Unreachable" }, detail: "nobody answers" }),
      );
    }
    return TerminalId.make("00000000-0000-4000-8000-00000000000b");
  });
  loft.answer("harnesses.endSignIn", () => undefined);
});

const dialogs = () => [...document.querySelectorAll<HTMLElement>("[role=dialog]")];
const inFront = () => dialogs().at(-1)?.textContent ?? "";
/** In what lies over all else: the terminal lies over the settings, and the question over both. */
const press = async (name: string) => {
  const found = () =>
    [...(dialogs().at(-1)?.querySelectorAll<HTMLElement>("button") ?? [])].findLast(
      (one) => (one.getAttribute("aria-label") ?? one.textContent) === name,
    );
  await app.until(name, () => found() !== undefined);
  flushSync(() => found()?.click());
};
const isClosed = () => app.until("the page alone", () => dialogs().length === 1);
const asked = (what: "harnesses.look" | "harnesses.endSignIn") => app.server.asked(what).length;
const opened = async () => {
  terminal = undefined;
  await press("Open shell");
  await app.until("the terminal", () => terminal !== undefined);
};

it("checks the account after closing a running shell", async () => {
  window.history.pushState(null, "", "/?settings=models");
  await app.press(NAME);
  await app.until("the shell row", () => inFront().includes("Shell on attic"));
  expect(inFront()).not.toContain("Sign in on attic");
  await opened();
  expect(inFront()).toContain(`Shell for ${NAME}`);
  expect(inFront()).not.toContain("Sign in to");
  expect(inFront()).not.toContain("oars login");
  // No empty strip above the terminal until a URL or code is printed.
  expect(dialogs().at(-1)?.querySelector(".h-9")).toBeNull();
  flushSync(() => terminal?.onPrinted?.(["Open https://auth.example.test/device and enter WDJB-MJHT"]));
  await app.until("the address and code", () => inFront().includes("https://auth.example.test/device"));
  expect(inFront()).toContain("WDJB-MJHT");
  const looked = asked("harnesses.look");
  expect(terminal?.isPrivate).toBe(true);
  await press("Close");
  await app.until("the question", () => inFront().startsWith("End the shell?"));
  expect(asked("harnesses.endSignIn")).toBe(0);
  await press("End");
  await isClosed();
  expect(asked("harnesses.endSignIn")).toBe(1);
  await app.until("a check on close", () => asked("harnesses.look") > looked);
});

it("checks as soon as the shell has ended, and closes without a question then", async () => {
  await opened();
  const looked = asked("harnesses.look");
  flushSync(() => terminal?.onEnd?.());
  await app.until("a check", () => asked("harnesses.look") > looked);
  const ended = asked("harnesses.endSignIn");
  await press("Close");
  await isClosed();
  expect(asked("harnesses.endSignIn")).toBe(ended + 1);
});

it("says that the environment is away, and tries again", async () => {
  isAway = true;
  terminal = undefined;
  await press("Open shell");
  await app.until("why not", () => inFront().includes("Environment attic is unavailable: nobody answers"));
  isAway = false;
  await press("Try again");
  await app.until("the terminal", () => terminal !== undefined);
  expect(inFront()).not.toContain("unavailable");
});
