import { openApp } from "./app.ts";
import { typeInto } from "./draw.ts";
import { coding } from "./runningPlugin.ts";

import { CredentialRef, OWN_STORE } from "@loft/domain/Credential";
import { NO_ZONE } from "@loft/domain/Zones";
import { ABOUT } from "@loft/plugin-s3/Bucket";
import { ConnectionId } from "@loft/plugin-s3/Connection";
import type { FoundBuckets, S3Connection } from "@loft/plugin-s3/Connection";
import { S3Rpcs } from "@loft/plugin-s3/S3Rpcs";
import { flushSync } from "react-dom";
import { beforeAll, beforeEach, expect, it } from "vite-plus/test";

// Which buckets agents reach is chosen by a person: none by itself, and all only with a key that lists them.

const KEY = CredentialRef.make("loft/garage-key");
const GARAGE: S3Connection = {
  id: ConnectionId.make("garage"),
  name: "garage",
  endpoint: "https://s3.example",
  region: "garage",
  credential: KEY,
  hasAll: false,
  except: [],
  zones: NO_ZONE,
  buckets: [],
};
let connections: ReadonlyArray<S3Connection> = [GARAGE];
let found: FoundBuckets;
const asked: Array<readonly [string, unknown]> = [];

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["tides"], (loft) => {
    loft.answer("plugins.watch", () => [[{ ...coding, ...ABOUT }]]);
    loft.answer("credentials.list", () => ({
      stores: [OWN_STORE],
      credentials: [{ ref: KEY, kind: "login", description: "", zones: NO_ZONE }],
    }));
    loft.answerFor("s3", S3Rpcs, {
      connections: () => connections,
      findBuckets: () => found,
      saveConnection: ({ newId: _newId, id, ...said }) => {
        asked.push(["save", { hasAll: said.hasAll, except: said.except }]);
        const saved = { ...GARAGE, ...said, id: id ?? GARAGE.id };
        connections = [saved];
        return saved;
      },
      addBuckets: ({ buckets }) => {
        asked.push(["add", buckets]);
      },
      saveBucket: ({ bucket, prefix }) => {
        asked.push(["bucket", { bucket, prefix }]);
      },
    });
  });
  window.history.pushState(null, "", "/connections?section=other");
  await app.until("the connection", () => document.body.textContent.includes("s3.example"));
});
beforeEach(() => {
  asked.splice(0);
});

const dialog = () => [...document.querySelectorAll<HTMLElement>("[role=dialog]")].at(-1);
const says = (text: string) => dialog()?.textContent.includes(text) === true;
const click = (element: HTMLElement | undefined) => {
  flushSync(() => {
    element?.click();
  });
};
const button = (name: string) =>
  [...(dialog()?.querySelectorAll<HTMLElement>("button, [role=radio]") ?? [])].find((one) => one.textContent === name);
const tick = (name: string) => {
  const label = [...(dialog()?.querySelectorAll("label") ?? [])].find((one) => one.textContent.startsWith(name));
  click(label?.querySelector("input") ?? undefined);
};
const choose = async () => {
  // What a test before this one saved is on the server before its dialog closes.
  await app.until("no such dialog any more", () => !says("Buckets of garage"));
  await app.press("More for garage");
  await app.press("Buckets…");
  await app.until("its buckets", () => says("Buckets of garage"));
};

it("opens the buckets that are ticked and no others, and never those of Loft's own files", async () => {
  found = { names: ["ledger", "photos"], own: ["loft-files"], whyNot: null };
  await choose();
  await app.until("the list", () => says("photos"));
  expect(says("Loft keeps its own files in loft-files")).toBe(true);
  tick("photos");
  click(button("Save"));
  await app.until("it to be saved", () => asked.length > 0);
  expect(asked).toEqual([["add", ["photos"]]]);
});

it("opens all buckets only as a choice that says what comes of it, with exceptions", async () => {
  await choose();
  await app.until("the list", () => says("photos"));
  expect(says("Buckets that are made later")).toBe(false);
  click(button("All buckets"));
  expect(says("Buckets that are made later are open to agents too")).toBe(true);
  tick("ledger");
  click(button("Save"));
  await app.until("it to be saved", () => asked.length > 0);
  expect(asked).toEqual([["save", { hasAll: true, except: ["ledger"] }]]);
});

it("offers no all buckets for a key that may not list, and asks for the name of one", async () => {
  found = { names: [], own: [], whyNot: "The access key of garage isn't allowed to do that" };
  await choose();
  await app.until("why there is no list", () => says("isn't allowed to do that"));
  expect(button("All buckets")).toBeUndefined();
  const [bucket, folder] = ["bucket", "prefix"].map((name) =>
    dialog()?.querySelector<HTMLInputElement>(`input[name=${name}]`),
  );
  flushSync(() => {
    if (bucket && folder) {
      typeInto(bucket, "photos");
      typeInto(folder, "/2026");
    }
  });
  click(button("Add"));
  await app.until("it to be added", () => asked.length > 0);
  expect(asked).toEqual([["bucket", { bucket: "photos", prefix: "2026/" }]]);
});
