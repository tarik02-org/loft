import { openApp } from "./app.ts";
import { typeInto } from "./draw.ts";
import { coding } from "./runningPlugin.ts";

import { EnvironmentId } from "@loft/domain/Environment";
import { PluginId } from "@loft/domain/Plugin";
import type { ProjectId } from "@loft/domain/Project";
import { PortalId } from "@loft/plugin-portal/Portal";
import type { OpenPortal, Portal } from "@loft/plugin-portal/Portal";
import { PortalRpcs } from "@loft/plugin-portal/PortalRpcs";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";

const STUDIO = EnvironmentId.make("00000000-0000-4000-8000-0000000000aa");
let domain: string | null = null;
let portals: ReadonlyArray<Portal> = [];
const wanted: Array<OpenPortal> = [];
const app = await openApp(["Tidewatch"], (loft) => {
  loft.answer("plugins.watch", () => [[{ ...coding, id: PluginId.make("portal"), name: "Portal" }]]);
  loft.answerFor("portal", PortalRpcs, {
    domain: () => domain,
    setDomain: (said) => {
      ({ domain } = said);
    },
    checkDomain: () => "There is no DNS entry for *.pages.example.com",
    portals: () => portals,
    listening: () => [
      { environmentId: STUDIO, name: "studio", isMain: true, ports: [{ port: 5173, program: "node" }] },
    ],
    openPortal: ({ newId: _newId, ...portal }) => {
      wanted.push(portal);
      const { lasts: _lasts, ...shown } = portal;
      const label = "tides-kxwpt";
      const opened = {
        ...shown,
        id: PortalId.make(label),
        label,
        url: `https://${label}.pages.example.com/`,
        until: null,
      };
      portals = [opened, ...portals];
      return opened;
    },
    closePortal: ({ id }) => {
      portals = portals.filter((portal) => portal.id !== id);
    },
  });
});

const settings = () => document.querySelector("[role=dialog]")?.textContent ?? "";
const field = (name: string) => document.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`);

const PRESSED = "button, [role=radio], [role=option]";
const nameOf = (one: Element) => one.getAttribute("aria-label") ?? one.textContent.trim();
/** The dialog that lies over the settings, or over that one. */
const front = () => [...document.querySelectorAll("[role=dialog], [role=alertdialog]")].at(-1);
const inFront = (name: string) =>
  [...(front()?.querySelectorAll<HTMLElement>(PRESSED) ?? [])].find((one) => nameOf(one) === name);
const press = async (name: string) => {
  await app.until(name, () => inFront(name) !== undefined);
  flushSync(() => {
    inFront(name)?.click();
  });
};

it("asks for a domain and nothing else, then opens a portal and closes it", async () => {
  await app.open("Tidewatch");
  window.history.pushState(null, "", "/threads/Tidewatch?settings=portal");
  await app.until("the domain", () => field("Domain") !== null);
  expect(settings()).not.toContain("Open portals");

  await app.fill("Domain", "pages.example.com");
  app.key("Enter", { on: field("Domain") });
  await app.until("the list", () => settings().includes("No open portals."));
  await app.press("Check");
  await app.until("what is wrong", () => settings().includes("There is no DNS entry"));

  await app.press("Add to Open portals");
  await press("In: which project?");
  await press("Tidewatch");
  await app.until("what listens", () => front()?.textContent.includes("studio") === true);
  const port = front()?.querySelector<HTMLInputElement>("input[aria-label=Port]");
  flushSync(() => {
    if (port !== null && port !== undefined) {
      typeInto(port, "5173");
    }
  });
  await press("Everybody");
  await press("A week");
  await press("Open");
  await app.until("the portal", () => settings().includes("tides-kxwpt.pages.example.com"));
  expect(wanted).toEqual([
    {
      projectId: expect.any(String) as ProjectId,
      target: { _tag: "Port", environmentId: STUDIO, port: 5173 },
      name: "Tidewatch",
      audience: "everybody",
      lasts: "week",
    },
  ]);

  await app.press("More for Tidewatch");
  await app.press("Close…");
  // The form that it was opened with may still be there, and is left by a button of that name.
  await app.until("the question", () => front()?.textContent.includes("Close Tidewatch?") === true);
  await press("Close");
  await app.until("none", () => settings().includes("No open portals."));
});
