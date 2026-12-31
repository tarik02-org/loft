import { openApp } from "./app.ts";
import { typeInto } from "./draw.ts";

import { EnvironmentId, EnvironmentName } from "@loft/domain/Environment";
import type { Environment } from "@loft/domain/Environment";
import { HarnessKindId } from "@loft/domain/Harness";
import { CredentialRef, OWN_STORE } from "@loft/domain/Credential";
import { NotFound } from "@loft/domain/error";
import { NO_ZONE } from "@loft/domain/Zones";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";

import { Refused } from "./standInServer.ts";

const host: Environment = {
  id: EnvironmentId.make("00000000-0000-4000-8000-00000000000a"),
  name: EnvironmentName.make("attic"),
  target: { _tag: "Ssh", host: "attic.test", user: "sam" },
  zones: NO_ZONE,
};
const SECRET = CredentialRef.make("loft/rower");
const FILES = {
  release: "v2.4.1",
  system: "Linux x64",
  files: ["darwin-arm64", "linux-x64"].map((one) => ({
    name: `rower-2.4.1-${one}.tar.gz`,
    file: `rower-{version}-${one}.tar.gz`,
  })),
  fitting: "rower-{version}-linux-x64.tar.gz",
};

const app = await openApp(["waiting"], (loft) => {
  loft.answer("environments.list", () => [host]);
  loft.answer("credentials.list", () => ({
    stores: [OWN_STORE],
    credentials: [{ ref: SECRET, kind: "secret", description: "Rower", zones: NO_ZONE, expiresAt: null }],
  }));
  loft.answer("harnesses.kinds", () => [
    { id: HarnessKindId.make("oars"), name: "Oars", version: "2.1.0", home: "https://oars.test", mark: "Claude" },
  ]);
  loft.answer("harnesses.files", ({ address, credential }) => {
    if (credential === null) {
      throw new Refused(new NotFound({ entity: "Repository", id: address }));
    }
    return FILES;
  });
  loft.answer("harnesses.save", ({ name, kind, environmentId, repository }) => ({
    name,
    kind,
    environmentId,
    folder: "~/oars",
    program: null,
    repository,
    state: null,
    models: [],
    signIn: "oars login",
  }));
});

/** That of the provider, which lies over the settings. */
const dialog = () =>
  [...document.querySelectorAll<HTMLElement>("[role=dialog]")].findLast((one) =>
    one.textContent.startsWith("New provider"),
  );
/** A menu that can be searched is a dialog too. */
const inFront = (name: string) =>
  [...document.querySelectorAll<HTMLElement>("[role=dialog] button, [role=dialog] [role=menuitem]")].findLast((one) =>
    (one.getAttribute("aria-label") ?? one.textContent).startsWith(name),
  );
const pressInFront = async (name: string) => {
  await app.until(`${name} in front`, () => inFront(name) !== undefined);
  flushSync(() => inFront(name)?.click());
};
/** Takes another option of the list that has this one. */
const choose = async (now: string, option: string) => {
  const list = () =>
    [...(dialog()?.querySelectorAll<HTMLElement>("[role=combobox]") ?? [])].find((one) =>
      one.textContent.includes(now),
    );
  await app.until(now, () => list() !== undefined);
  flushSync(() => list()?.click());
  const found = () =>
    [...document.querySelectorAll<HTMLElement>("[role=option]")].find((one) => one.textContent.includes(option));
  await app.until(option, () => found() !== undefined);
  flushSync(() => found()?.click());
};

it("takes a program from a repository, with the file that is for the host", async () => {
  window.history.pushState(null, "", "/?settings=models");
  await app.press("Add to Providers");
  await choose("Another one", "Oars");
  await choose("Updated by Loft", "From a repository");
  const field = dialog()?.querySelector<HTMLInputElement>("input[name=repository]");
  if (field === null || field === undefined) {
    throw new Error("There is no field for the repository");
  }
  typeInto(field, "https://gitlab.test/boats/rower/-/releases");
  await app.until("that it is not found", () => dialog()?.textContent.includes("you need a credential") === true);
  await pressInFront("Credential: None");
  await pressInFront("rower");
  await app.until("the file", () => dialog()?.textContent.includes("rower-2.4.1-linux-x64.tar.gz") === true);
  expect(dialog()?.textContent).toContain("File for Linux x64");
  expect(dialog()?.textContent).toContain("Release v2.4.1");
  await pressInFront("Save");
  await app.until("it to be saved", () => app.server.asked("harnesses.save").length > 0);
  expect(app.server.asked("harnesses.save")).toEqual([
    {
      name: "oars",
      kind: "oars",
      environmentId: host.id,
      folder: null,
      program: null,
      repository: { address: "https://gitlab.test/boats/rower", file: FILES.fitting, credential: SECRET },
    },
  ]);
});
