// @module-tag database
import { waitUntil } from "@loft/domain/testing/waiting";
import { MethodId, ServiceId } from "@loft/domain/Connection";
import { OWN_STORE } from "@loft/domain/Credential";
import type { CredentialRef } from "@loft/domain/Credential";
import { InstanceRef } from "@loft/domain/Equipment";
import type { ThreadId } from "@loft/domain/Thread";
import type { ProjectId } from "@loft/domain/Project";
import type { ZoneId } from "@loft/domain/Zone";
import { NO_ZONE, onlyIn } from "@loft/domain/Zones";
import { Browsers } from "@loft/plugin-aperture/server/Browsers";
import { aperturePlugin } from "@loft/plugin-aperture/server/plugin";
import { Servers } from "@loft/plugin-aperture/server/Servers";
import { Tabs } from "@loft/plugin-aperture/server/Tabs";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, layer } from "@effect/vitest";

import { makeThreadPlugins } from "../src/agent/threadPlugins.ts";
import { Connections } from "../src/credentials/Connections.ts";
import { makeKeychain } from "../src/keychain/keychain.ts";
import { Equipment } from "../src/equipment/Equipment.ts";
import { APERTURE_TOKEN, startAperture } from "@loft/plugin-aperture/testing/fakeAperture";
import { environment, removeProject, say, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { forFile } from "./support/forFile.ts";
import { call, resultOf } from "./support/plain.ts";
import { saveZone } from "./support/saidSettings.ts";
import { ofTool, projectSays } from "./support/policies.ts";
import { hastened } from "./support/hastened.ts";
import { lettingOut } from "./support/lettingOut.ts";
import { toldBy } from "./support/toldBy.ts";

const app = lettingOut([aperturePlugin], Effect.all({ servers: Servers, browsers: Browsers, tabs: Tabs }));
const aperture = await forFile(startAperture());
let made = 0;
const tokenFor = Effect.fnUntraced(function* (zoneId: ZoneId, value = APERTURE_TOKEN) {
  made += 1;
  return yield* (yield* makeKeychain()).create({
    store: OWN_STORE,
    name: `aperture-${made}`,
    description: "",
    zones: onlyIn(zoneId),
    value: { _tag: "Secret", value },
  });
});
const adding = (credential: CredentialRef, place: string | null = null) => ({
  address: `${aperture.origin}/`,
  credential,
  place,
});
/** A thread in a zone that has an Aperture. */
const working = Effect.gen(function* () {
  const { id: zoneId, name } = yield* zone;
  yield* saveZone(zoneId, {
    name,
    settings: { equipment: { "*": "on" } },
  });
  const { servers, browsers, tabs } = yield* app.services;
  const server = yield* servers.add(adding(yield* tokenFor(zoneId)));
  const { id, projectId } = yield* thread([yield* environment(zoneId)]);
  return { id, projectId, server, browsers, tabs };
});
const ask = Effect.fnUntraced(function* (id: ThreadId, tool: string, input: Record<string, unknown> = {}) {
  return resultOf(yield* say(id, call(`aperture__${tool}`, input)));
});
const forgotten = (projectId: ProjectId) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    sql`SELECT 1 FROM plugin_aperture.browsers WHERE project_id IS NULL OR project_id = ${projectId}`.pipe(
      waitUntil(`the browsers of project ${projectId} to be forgotten`, (rows) => rows.length === 0),
    ),
  );

/** How Aperture does is told whenever it answers, which has nothing to do with the database. */
const ofBrowsers = (heard: ReadonlyArray<string>) => heard.filter((topic) => topic !== "aperture/statuses");

// What browsers do is in `browsers.test.ts`, `tabs.test.ts` and `leadingBrowsers.test.ts` of the plugin.

layer(LoftTest({ plugins: [aperturePlugin, app.plugin], clock: hastened("5 seconds") }), {
  excludeTestServices: true,
  timeout: "1 minute",
})((it) => {
  it.effect("offers session tools on open and resume without changing instructions or bypassing policies", () =>
    Effect.gen(function* () {
      const { id, projectId, browsers } = yield* working;
      aperture.workshop.tools.push({
        name: "snapshot",
        inputSchema: { type: "object", properties: { tab: { type: ["integer", "string"] } } },
      });
      const { offer } = yield* makeThreadPlugins({ id, projectId, parent: null }, Effect.void, () => ({
        spawner: () => Effect.die("unused"),
        startOrAttach: () => Effect.die("unused"),
      }));
      const before = yield* offer;
      const script = call("codemode", {
        code: `return [/\\bsnapshot\\b/.test(await api("aperture")), await tools.aperture__snapshot({tab:1})]`,
      });
      const afterCall = Effect.fnUntraced(function* (tool: string) {
        const items = yield* say(id, `${call(tool, {})}\nthen ${script}`);
        return resultOf(items.filter(({ content }) => content._tag === "ToolResult" && content.name === "codemode"))
          ?.text;
      });
      const browser = yield* browsers.create(projectId);
      yield* browsers.suspend(browser.id);
      expect(yield* afterCall("aperture__screenshot")).toBe('[true,"called snapshot"]');
      const after = yield* offer;
      expect(after.map((one) => one.instructions)).toEqual(before.map((one) => one.instructions));
      const snapshot = after
        .flatMap((one) => one.toolsets)
        .filter((set) => set.isDeferred)
        .flatMap((set) => set.tools)
        .find((tool) => tool.name === "aperture__snapshot");
      expect(snapshot?.parameters).toMatchObject({
        properties: { browser: { type: "string" }, tab: { anyOf: [{ type: "integer" }, { type: "string" }] } },
      });
      yield* browsers.remove(browser.id);
      expect(yield* afterCall("aperture__open_browser")).toBe('[true,"called snapshot"]');
      yield* projectSays(projectId, ofTool("aperture/snapshot", "never"));
      expect(resultOf(yield* say(id, script))?.text).toContain("do not allow this");
      expect(aperture.workshop.calls.filter((one) => one.startsWith("snapshot "))).toHaveLength(2);
    }),
  );

  it.effect("keeps the browser and the tab each call used, even where neither was named", () =>
    Effect.gen(function* () {
      const { id, projectId, browsers } = yield* working;
      const first = yield* browsers.create(projectId);
      const shot = yield* ask(id, "screenshot");
      const worked = yield* ask(id, "execute", { code: "return 1", tab: 1 });
      const opened = yield* ask(id, "open_browser", { isNew: true, url: "https://shop.example/" });
      const [next] = yield* browsers.ofProject(projectId);
      expect(shot?.callLink).toEqual({ plugin: "aperture", kind: "browser", id: `${first.id}/2` });
      expect(worked?.callLink?.id).toBe(`${first.id}/1`);
      expect(next?.id).not.toBe(first.id);
      const tab = next === undefined ? undefined : aperture.sessions.get(next.sessionId)?.tabs.at(-1)?.tab;
      expect(tab).toBeDefined();
      expect(opened?.callLink?.id).toBe(`${next?.id}/${tab}`);
    }),
  );

  it.effect("names a sign-in after the account that Aperture says the token is of", () =>
    Effect.gen(function* () {
      const connections = yield* Connections;
      const ref = yield* connections.connect({
        service: ServiceId.make("aperture"),
        address: aperture.origin,
        method: MethodId.make("token"),
        name: "browsers",
        zones: NO_ZONE,
        again: null,
        value: { _tag: "Token", token: Redacted.make(APERTURE_TOKEN) },
      });
      const login = (yield* connections.get(ref))?.login;
      expect(login).toBe("Loft bot");
    }),
  );

  it.effect("offers browsers only to threads whose zone has the token", () =>
    Effect.gen(function* () {
      yield* working;
      const { id } = yield* thread([yield* environment((yield* zone).id)]);
      const answer = yield* ask(id, "open_browser");
      expect(answer?.text).toContain("aperture__open_browser is not available");
    }),
  );

  it.effect(
    "has the database tell the app of browsers and their tabs, also as their project goes, and not of each use",
    () =>
      Effect.gen(function* () {
        const { projectId, browsers, tabs } = yield* working;
        const another = yield* working;
        // What other tests have left is deleted meanwhile, which is told too.
        yield* forgotten(another.projectId);
        const { heard: created } = yield* toldBy(browsers.create(projectId));
        const [browser] = yield* browsers.ofProject(projectId);
        const { id } = yield* Effect.fromNullishOr(browser);
        const { heard: used } = yield* toldBy(Effect.flatMap(browsers.get(id), (one) => browsers.use(one)));
        yield* browsers.suspend(id);
        const { heard: closed } = yield* toldBy(tabs.close({ id, tab: 1 }));
        const ofProject = yield* tabs.ofProject(projectId);
        const ofAnother = yield* tabs.ofProject(another.projectId);
        const { heard: removed } = yield* toldBy(removeProject(projectId));
        const seen = {
          created,
          used: ofBrowsers(used),
          closed: ofBrowsers(closed),
          removed,
          ofProject: ofProject.map(({ tab }) => tab),
          ofAnother,
        };
        expect(seen.created).toContain("aperture/browsers");
        expect(seen.used).toEqual([]);
        expect(seen.closed).toEqual(["aperture/browsers"]);
        expect(seen.removed).toContain("aperture/browsers");
        expect(seen.ofProject).toEqual([1]);
        expect(seen.ofAnother).toEqual([]);
      }),
  );

  it.effect("brings an Aperture in when a person opens a browser on it, and lets agents name another", () =>
    Effect.gen(function* () {
      const { id: zoneId, name } = yield* zone;
      const { servers, browsers } = yield* app.services;
      const [first, second] = [
        yield* servers.add(adding(yield* tokenFor(zoneId))),
        yield* servers.add(adding(yield* tokenFor(zoneId))),
      ];
      const settings = { mains: { aperture: InstanceRef.make(`aperture/${second.name}`) } };
      yield* saveZone(zoneId, { name, settings });
      const { id, projectId } = yield* thread([yield* environment(zoneId)]);
      const before = yield* ask(id, "list_browsers");
      const byHand = yield* browsers.create(projectId);
      const here = yield* servers.hereIn(projectId);
      const equipment = yield* Equipment;
      yield* equipment.bring(projectId, InstanceRef.make(`aperture/${first.name}`), "person");
      const named = yield* ask(id, "open_browser", { aperture: first.name });
      const stranger = yield* ask(id, "open_browser", { aperture: "nowhere" });
      const seen = { first, second, before, byHand, here, named, stranger, all: yield* browsers.ofProject(projectId) };

      expect(seen.before?.text).toContain("not available");
      // The main one, though neither was there.
      expect(seen.byHand.serverId).toBe(seen.second.id);
      expect(seen.here.map((one) => one.id)).toEqual([seen.second.id]);
      expect(seen.named?.text).toContain(`"aperture":"${seen.first.name}"`);
      expect(seen.all.map(({ serverId }) => serverId)).toContain(seen.first.id);
      expect(seen.stranger).toMatchObject({ isError: true, text: expect.stringContaining("no Aperture nowhere") });
    }),
  );
});
