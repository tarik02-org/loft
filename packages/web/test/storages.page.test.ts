import { openApp } from "./app.ts";
import { typeInto } from "./draw.ts";
import { coding } from "./runningPlugin.ts";

import { CredentialRef } from "@loft/domain/Credential";
import type { PluginInfo } from "@loft/domain/Plugin";
import { StorageId } from "@loft/domain/Storage";
import type { Storage } from "@loft/domain/Storage";
import { ThreadId } from "@loft/domain/Thread";
import { ABOUT } from "@loft/plugin-s3/Bucket";
import { inBucket } from "@loft/plugin-s3/testing/s3Server";
import { beforeAll, expect, it } from "vite-plus/test";

const [HERE, BUCKET] = [StorageId.make("here"), StorageId.make("bucket")];
const here: Storage = {
  id: HERE,
  name: "Loft's server",
  place: { _tag: "Folder" },
  isAway: false,
  takesNew: true,
  count: 12,
  size: 3_000_000,
  moving: null,
};
const bucket: Storage = {
  ...here,
  id: BUCKET,
  name: "harbour",
  place: inBucket(
    { endpoint: "https://s3.example", region: "auto", bucket: "harbour", prefix: "" },
    CredentialRef.make("loft/harbour"),
  ),
  takesNew: false,
  count: 0,
  size: 0,
};

const row = (id: string) => document.querySelector(`[data-setting="${id}"]`)?.textContent ?? "";

const s3: PluginInfo = { ...coding, ...ABOUT };
const go = (search: string) => {
  window.history.pushState(null, "", `/threads/garden?${search}`);
};
/** What lies over the settings, which are a dialog themselves. */
const above = () => [...document.querySelectorAll("[role=dialog], [role=alertdialog]")].at(-1);
const field = () => above()?.querySelector<HTMLInputElement>("input[name=region]") ?? undefined;
const turner = () => document.querySelector<HTMLElement>('[role=dialog] [role=switch][aria-label="S3"]');
let storages: ReadonlyArray<Storage> = [here, bucket];
let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["garden"], (server) => {
    server.answer("plugins.watch", () => [[s3]]);
    server.answer("plugins.turn", () => undefined);
    server.answer("storages.list", () => storages);
    server.answer("storages.change", () => undefined);
    server.answer("storages.move", () => undefined);
    server.answer("storages.stop", () => undefined);
    server.answer("storages.remove", () => undefined);
  });
  await app.open("garden");
});

it("shows each storage with what is in it, and moves all to another one", async () => {
  const { server } = app;
  go("settings=files");
  await app.until("the storages", () => row(BUCKET).includes("s3.example"));
  expect([row(HERE), row(BUCKET)]).toEqual([
    expect.stringContaining("New files"),
    expect.not.stringContaining("New files"),
  ]);

  await app.press("More for Loft's server");
  await app.press("Move all to");
  await app.press("harbour");
  await app.until("it to be asked", () => server.asked("storages.move").length > 0);
  expect(server.asked("storages.move")).toEqual([{ storageId: HERE, to: BUCKET }]);

  storages = [
    { ...here, takesNew: false, moving: { to: BUCKET, done: 0.426, problem: null, unmoved: [] } },
    { ...bucket, takesNew: true },
  ];
  server.tell("changes.watch", [["storages"]]);
  await app.until("how far it is", () => row(HERE).includes("To harbour, 42 %"));
  await app.press("Stop moving Loft's server");
  await app.until("it to be stopped", () => server.asked("storages.stop").length > 0);

  storages = [
    {
      ...here,
      takesNew: false,
      moving: {
        to: BUCKET,
        done: 0.99,
        problem: "1 was not moved",
        unmoved: [{ _tag: "File", name: "tides.pdf", thread: { id: ThreadId.make("garden"), title: "Garden" } }],
      },
    },
    { ...bucket, takesNew: true },
  ];
  server.tell("changes.watch", [["storages"]]);
  await app.until("what was not moved", () => row(HERE).includes("1 was not moved: tides.pdf in Garden"));
  await app.press("Try again");
  await app.until("it to be tried again", () => server.asked("storages.move").length > 1);
  expect(server.asked("storages.move").at(-1)).toEqual({ storageId: HERE, to: BUCKET });
});

it("changes how a bucket is reached in the form of its plugin, and leaves the rest as it is", async () => {
  storages = [here, bucket];
  app.server.tell("changes.watch", [["storages"]]);
  await app.until("the bucket", () => !row(HERE).includes("not moved"));
  await app.press("harbour");
  await app.until("the form", () => field()?.value === "auto");
  const region = field();
  if (region !== undefined) {
    typeInto(region, "eu");
    region.form?.requestSubmit();
  }
  await app.until("it to be saved", () => app.server.asked("storages.change").length > 0);
  expect(app.server.asked("storages.change")).toEqual([
    {
      storageId: BUCKET,
      name: "harbour",
      settings: { endpoint: "https://s3.example", region: "eu", bucket: "harbour", prefix: "" },
      credential: "loft/harbour",
    },
  ]);
});

it("asks before a plugin is turned off that files need, and says at the storage that they are away", async () => {
  const { server } = app;
  storages = [here, { ...bucket, count: 3, takesNew: false }];
  go("settings=plugins&row=s3");
  await app.until("its switch", () => turner() !== null);
  turner()?.click();
  await app.until("the question", () => document.body.textContent.includes("Turn off S3?"));
  expect(document.body.textContent).toContain("3 files and archives in harbour can't be opened until it's on again.");
  expect(server.asked("plugins.turn")).toEqual([]);
  [...(above()?.querySelectorAll("button") ?? [])].find(({ textContent }) => textContent === "Turn off")?.click();
  await app.until("it to be turned off", () => server.asked("plugins.turn").length > 0);
  expect(server.asked("plugins.turn")).toEqual([{ id: s3.id, isOn: false }]);

  server.tell("plugins.watch", [[{ ...s3, state: { _tag: "Off" } }]]);
  storages = [here, { ...bucket, count: 3, isAway: true }];
  server.tell("changes.watch", [["storages"]]);
  go("settings=files");
  await app.until("why", () => row(BUCKET).includes("The plugin S3 is off or not running."));
  expect(row(BUCKET)).toContain("Unavailable");
  expect(document.querySelector('[aria-label="Add to Storages"]')).toBeNull();
});
