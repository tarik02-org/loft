import { openApp } from "./app.ts";
import { typeInto } from "./draw.ts";
import { coding } from "./runningPlugin.ts";
import { Refused } from "./standInServer.ts";

import type { Environment } from "@loft/domain/Environment";
import { EnvironmentId, EnvironmentUnavailable } from "@loft/domain/Environment";
import { PluginId } from "@loft/domain/Plugin";
import type { Host } from "@loft/plugin-ssh/Host";
import { HostId, HostProblem } from "@loft/plugin-ssh/Host";
import { SshRpcs } from "@loft/plugin-ssh/SshRpcs";
import { flushSync } from "react-dom";
import { beforeAll, expect, it } from "vite-plus/test";

// A host that does not answer as it is added is there all the same, and its key can be trusted later.

const UNREACHABLE = "ssh: connect to host 10.0.0.11 port 22: Network is unreachable";
let hosts: ReadonlyArray<Host> = [];
let environments: ReadonlyArray<Environment> = [];

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["tides"], (loft) => {
    loft.answer("plugins.watch", () => [[{ ...coding, id: PluginId.make("ssh"), name: "SSH" }]]);
    loft.answerFor("ssh", SshRpcs, {
      hosts: () => hosts,
      shells: () => [],
      saveHost: ({ newId = "a", ...said }) => {
        const host = { ...said, id: said.id ?? HostId.make(newId), isTrusted: false };
        hosts = [...hosts.filter(({ id }) => id !== host.id), host];
        return host;
      },
      untrusted: () => {
        throw new Refused(new HostProblem({ detail: UNREACHABLE }));
      },
    });
    loft.answer("computers.waiting", () => []);
    loft.answer("environments.list", () => environments);
    loft.answer("environments.create", ({ newId = "a", ...said }) => {
      const environment = { ...said, id: EnvironmentId.make(newId) };
      environments = [...environments, environment];
      return environment;
    });
    loft.answer("environments.hostKey", () => {
      throw new Refused(
        new EnvironmentUnavailable({ environment: "harbour", reason: { _tag: "Unreachable" }, detail: UNREACHABLE }),
      );
    });
  });
});

const dialog = () => [...document.querySelectorAll<HTMLElement>("[role=dialog]")].at(-1);
const titleNow = () => dialog()?.querySelector("[data-slot=dialog-title]")?.textContent;
const saysNoAnswer = () => app.until("that it does not answer", () => titleNow()?.includes("responding") === true);
const inDialog = (name: string) =>
  [...(dialog()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((one) => one.textContent === name);
const press = async (name: string) => {
  await app.until(`${name} to press`, () => inDialog(name)?.disabled === false);
  flushSync(() => {
    inDialog(name)?.click();
  });
};
const fill = async (field: string, text: string) => {
  const found = () => dialog()?.querySelector<HTMLInputElement>(`input${field}`) ?? undefined;
  await app.until(`the field ${field}`, () => found() !== undefined);
  flushSync(() => {
    const input = found();
    if (input !== undefined) {
      typeInto(input, text);
    }
  });
};

it("says that a new SSH host is added, though it does not answer, and lets a person trust it later", async () => {
  window.history.pushState(null, "", "/connections?section=hosts");
  await app.press("Connect SSH host");
  await fill("[placeholder='web-1']", "harbour");
  await fill("[name=address]", "10.0.0.11");
  await fill("[name=user]", "deploy");
  await press("Save");
  await saysNoAnswer();
  expect(titleNow()).toBe("harbour is added, but isn't responding");
  expect(dialog()?.textContent).toContain(UNREACHABLE);
  await press("Trust later");
  await app.until(
    "the host among the others",
    () => document.querySelector("[data-anchor=connections]")?.textContent.includes("Not trusted") === true,
  );
  expect(hosts.map(({ name }) => name)).toEqual(["harbour"]);

  await app.press("More for harbour");
  await app.press("Trust…");
  await saysNoAnswer();
  expect(titleNow()).toBe("harbour isn't responding");
  await press("Trust later");
});

it("says the same of a new environment over SSH", async () => {
  window.history.pushState(null, "", "/environments");
  await app.press("Add to Environments");
  await app.press("Over SSH…");
  await fill("[placeholder=nimbus]", "harbour");
  await fill("[name=host]", "10.0.0.11");
  await press("Save");
  await saysNoAnswer();
  expect(titleNow()).toBe("harbour is added, but isn't responding");
  await press("Trust later");
  await app.until("no dialog", () => dialog() === undefined);
  expect(environments.map(({ name }) => name)).toEqual(["harbour"]);

  await app.press("More for harbour");
  await app.press("Check key and connection…");
  await saysNoAnswer();
  expect(titleNow()).toBe("harbour isn't responding");
});
