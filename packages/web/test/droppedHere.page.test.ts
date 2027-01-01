import { openApp, user } from "./app.ts";
import { bridge } from "./shell.ts";

import { AttachmentId } from "@loft/domain/Attachment";
import type { Computer } from "@loft/domain/Computer";
import { EnvironmentId } from "@loft/domain/Environment";
import type { ShellBridge, ShellComputer } from "@loft/domain/Shell";
import { NO_ZONE } from "@loft/domain/Zones";
import { expect, it } from "vite-plus/test";

// What is dropped on a message in the desktop app, which knows where it is.

const studio = EnvironmentId.make("studio");
const computer: Computer = {
  environmentId: studio,
  key: "a key",
  system: "macos",
  arch: "aarch64",
  state: "Connected",
  seenAt: 0,
  version: null,
  update: null,
  paused: null,
  trouble: null,
  tickets: [],
  rules: { folders: [{ path: "/work", access: "write" }], network: "off", sites: [] },
};
const here: ShellComputer = { protocol: 1, belongs: "here", key: "a key" };

/** What the page asked of the shell, by the names of files and the paths. */
const asked: Array<string> = [];
let ends = 0;
const ELSEWHERE = new Set(["film.mov", "holidays", "kim"]);
const shell: ShellBridge = {
  ...bridge,
  heedComputer: (heed) => {
    heed(here);
    return () => undefined;
  },
  pathOf: ({ name }) => (ELSEWHERE.has(name) ? `/home/kim/${name}` : `/work/${name}`),
  give: async ({ name }) => {
    asked.push(`give ${name}`);
    return name === "kim"
      ? { _tag: "NotGiven", why: "Your home folder has your keys and sign-ins in it" }
      : { _tag: "Given", path: `/home/kim/${name}` };
  },
  takeBack: async (path, mayEnd) => {
    asked.push(`take ${path}${mayEnd ? " and end" : ""}`);
    return ends > 0 && !mayEnd ? { _tag: "WouldEnd", commands: ends } : { _tag: "Taken" };
  },
};
Object.assign(window, { loftShell: shell });

const LARGE = 11 * 1024 * 1024;
const sized = (name: string, size: number) => Object.defineProperty(new File([], name), "size", { value: size });

/** Drops them on the message field, as a browser tells of it. */
const drop = (files: ReadonlyArray<File>, folders: ReadonlyArray<string>) => {
  const all = [...files, ...folders.map((name) => new File([], name))];
  const event = new Event("drop", { bubbles: true, cancelable: true });
  const dataTransfer = {
    types: ["Files"],
    files: all,
    getData: () => "",
    items: all.map((file) => ({
      kind: "file",
      getAsFile: () => file,
      webkitGetAsEntry: () => ({ isDirectory: folders.includes(file.name) }),
    })),
  };
  document.querySelector("[contenteditable=true]")?.dispatchEvent(Object.assign(event, { dataTransfer }));
};
// Of a file it is known where it is only once the server has its link.
const isSettled = (one: string) => /Read only|on studio|home folder/.test(one);
const attached = () => [...document.querySelectorAll("[aria-label=Attached] > li")].map((one) => one.textContent);

const at = (path: string) => ({ environmentId: studio, path });
const place = (path: string) => ({ environmentId: studio, environment: "studio", path });
const app = await openApp(["tides", "holidays"], (server) => {
  server.answer("environments.list", () => [
    { id: studio, name: "studio", target: { _tag: "Computer" }, zones: NO_ZONE },
  ]);
  server.answer("computers.list", () => [
    {
      ...computer,
      tickets: [
        { path: "/home/kim/film.mov", waits: false, isUsed: false },
        { path: "/home/kim/holidays", waits: false, isUsed: true },
      ],
    },
  ]);
  server.answer("files.link", ({ path, size, isGiven }) =>
    path.startsWith("/work/") || isGiven === true
      ? { id: AttachmentId.make(path), name: path.split("/").at(-1) ?? "", mimeType: "video/quicktime", size }
      : "NotGiven",
  );
  server.answer("files.states", ({ ids }) =>
    ids.map((id) => ({ id, state: "Here", size: LARGE, link: place(id), path: null })),
  );
});

it("leaves files where they are, has agents read them there, and says why a folder does not go along", async () => {
  await app.open("tides");
  app.leaveField();
  drop([sized("talk.mov", LARGE), sized("film.mov", LARGE)], ["site", "holidays", "kim"]);
  app.typeAtCaret("here");
  expect(app.written()).toMatch(/here$/);
  await app.until("what was dropped", () => attached().filter(isSettled).length === 5);
  expect(attached().toSorted()).toEqual([
    expect.stringContaining("Your home folder has your keys"),
    expect.stringMatching(/^film\.movRead only/),
    expect.stringMatching(/^holidaysRead only/),
    expect.stringMatching(/^siteon studio/),
    expect.stringMatching(/^talk\.movon studio/),
  ]);
  expect(asked.toSorted()).toEqual(["give film.mov", "give kim"]);
  expect(app.server.asked("files.link")).toContainEqual({ ...at("/home/kim/film.mov"), size: LARGE, isGiven: true });

  // No conversation has the one yet, and one has the other.
  asked.length = 0;
  await app.press("Remove holidays");
  await app.press("Remove film.mov");
  await app.until("the computer to be asked", () => asked.length > 0);
  expect(asked).toEqual(["take /home/kim/film.mov"]);
});

it("says of what a message was sent with that agents only read it, and takes it away once the person has agreed", async () => {
  app.say("holidays", "idle", [user("Sort these", { folders: [place("/home/kim/holidays")] })]);
  await app.open("holidays");
  await app.sees("Read only, from this computer");
  asked.length = 0;
  ends = 2;
  await app.press("Stop sharing holidays");
  await app.press("Stop sharing");
  await app.until("the end of what ran", () => asked.length === 2);
  expect(asked).toEqual(["take /home/kim/holidays", "take /home/kim/holidays and end"]);
});
