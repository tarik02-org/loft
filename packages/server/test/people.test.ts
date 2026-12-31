// @module-tag database
import { PluginId } from "@loft/domain/Plugin";
import type { Known, Met } from "@loft/domain/Who";
import { onlyIn } from "@loft/domain/Zones";
import { ForgeKind } from "@loft/plugin-coding/contract/Forge";
import { codingPlugin } from "@loft/plugin-coding/server/plugin";
import { githubPlugin } from "@loft/plugin-github/server/plugin";
import { Mentions } from "@loft/plugin/server/Mentions";
import { People, PeopleProblem } from "@loft/plugin/server/People";
import type { PeopleAt, PeopleSource } from "@loft/plugin/server/People";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import { Tools } from "@loft/plugin/server/Tools";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { beforeEach, expect, layer } from "@effect/vitest";

import {
  TRACKER_PEOPLE,
  anIssue,
  fakeTrackerPlugin,
  issues,
  known,
  resetForge,
} from "@loft/plugin-coding/testing/fakeForge";
import { hostHandler, makeHost } from "./support/fakes/githubHost.ts";
import { codingApp, tokenFor, working } from "./support/kits/forgeKit.ts";
import { startOutside } from "./support/kits/mcpServer.ts";
import { lettingOut } from "./support/lettingOut.ts";
import { zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { ask, use } from "./support/tools.ts";

// Who people of services are: for whatever looks for them, and with what an agent has read.

const PIER = "https://pier.example";
const anna: Known = { service: "pier", place: PIER, id: "7", handle: "anna", name: "Anna K.", isBot: false };

/** The accounts at the pier, by the names of their places. */
let accounts: Array<Pick<PeopleAt, "name" | "credential" | "zones"> & { readonly problem?: string }> = [];
/** With which account the pier was asked for whom. */
let asked: Array<string> = [];
let refusal: string | undefined;
/** What the pier has confirmed, by the IDs of people. */
let addresses: Record<string, string> = {};
beforeEach(() => {
  accounts = [];
  asked = [];
  refusal = undefined;
  crew = {};
  outgoing = [];
  addresses = {};
  resetForge();
});

const answer = <A>(what: string, found: A) =>
  Effect.suspend(() => {
    asked.push(what);
    return refusal === undefined ? Effect.succeed(found) : Effect.fail(new PeopleProblem({ detail: refusal }));
  });
const pier = (more: Partial<PeopleSource> = {}): PeopleSource => ({
  service: "pier",
  name: "Pier",
  areNamesKept: true,
  list: Effect.sync(() => accounts.map((account, index) => Object.assign({ key: `${index}`, problem: null }, account))),
  me: ({ key }) => Effect.succeed(key === "0" ? anna : undefined),
  lookUp: ({ key }, { id }) => answer(`${key} for ${id}`, id === anna.id ? anna : undefined),
  search: ({ key }, words) => answer(`${key} for ${words}`, [anna]),
  write: ({ handle }, label) => `@${handle ?? label}`,
  confirmedAddress: (_at, { id }) =>
    Effect.sync(() => {
      const address = addresses[id];
      return address === undefined ? undefined : Redacted.make(address);
    }),
  ...more,
});
const pierPlugin = ServerPlugin.make({
  id: "pier",
  name: "Pier",
  description: "",
  layer: People.addMade(Effect.succeed(pier())),
});
const quietPlugin = ServerPlugin.make({
  id: "quiet",
  name: "Quiet",
  description: "",
  layer: People.addMade(Effect.succeed(pier({ service: "quiet", areNamesKept: false, list: Effect.succeed([]) }))),
});

/** Whom the crew knows at the pier, by the IDs of links. */
let crew: Record<string, ReadonlyArray<Known>> = {};
/** What was written to the pier, as it went there. */
let outgoing: ReadonlyArray<string> = [];
const crewPlugin = ServerPlugin.make({
  id: "crew",
  name: "Crew",
  description: "",
  layer: Layer.merge(
    Tools.addMade(
      Effect.gen(function* () {
        const people = yield* People;
        return {
          instructions: "",
          tools: [
            PluginTool.make({
              name: "write",
              category: "read",
              description: "",
              input: Schema.Struct({ text: Schema.String }),
              run: Effect.fnUntraced(function* ({ text }) {
                const written = yield* people.written(text, { service: "pier", key: "0" });
                outgoing = [...outgoing, written];
                return "written";
              }),
            }),
          ],
        };
      }),
    ),
    Mentions.addMade(
      Effect.succeed([
        {
          kind: "person",
          like: "crew/write",
          read: () => Effect.succeed("somebody"),
          whoIn: (id: string, service: string) =>
            Effect.sync(() => (crew[id] ?? []).filter((one) => one.service === service)),
        },
      ]),
    ),
  ),
});

const app = lettingOut([], People);
// Both would be called the same.
const coding = { ...codingApp.plugin, id: PluginId.make("coding-app") };

const met = (login: string, how: Met["how"]): Met => ({
  service: "tracker",
  place: TRACKER_PEOPLE,
  placeName: "tracker.example",
  id: `id-${login}`,
  isBot: false,
  how,
});

const link = (label: string, who: string) => `[@${label}](loft:crew/person/${who})`;

layer(
  LoftTest({
    plugins: [pierPlugin, quietPlugin, crewPlugin, codingPlugin, githubPlugin, fakeTrackerPlugin, app.plugin, coding],
  }),
  { excludeTestServices: true, timeout: "1 minute" },
)((it) => {
  it.effect("tells of the people that accounts of the zone see, and of no others", () =>
    Effect.gen(function* () {
      const people = yield* app.services;
      const [work, home] = [(yield* zone).id, (yield* zone).id];
      accounts = [
        { name: "pier.example", credential: yield* tokenFor([work], "a") },
        { name: "pier.example", credential: yield* tokenFor([work, home], "b") },
        { name: "other.example", credential: yield* tokenFor([home], "c") },
      ];
      const namesIn = (...zones: Parameters<typeof people.places>[0]) =>
        Effect.map(people.places(zones), (places) => places.map(({ key, name }) => `${key} ${name}`));
      const seen = {
        work: yield* namesIn(work),
        home: yield* namesIn(home),
        both: yield* namesIn(work, home),
        nowhere: yield* namesIn(),
        found: yield* people.search({ service: "pier", key: "0" }, " anna ", [work]),
        nothing: yield* people.search({ service: "pier", key: "0" }, "  ", [work]),
        foreign: yield* Effect.flip(people.search({ service: "pier", key: "2" }, "anna", [work])),
        foreigner: yield* people.lookUp(anna, []),
      };
      // One account is enough for a place.
      expect(seen.work).toEqual(["0 pier.example"]);
      expect(seen.home).toEqual(["1 pier.example", "2 other.example"]);
      expect(seen.both).toEqual(["1 pier.example"]);
      expect(seen.nowhere).toEqual([]);
      expect(seen.found).toEqual([anna]);
      expect(seen.nothing).toEqual([]);
      expect(seen.foreign.message).toBe("The account no longer exists");
      expect(seen.foreigner).toBeUndefined();
      expect(asked).toEqual(["0 for anna"]);
    }),
  );

  it.effect("goes by the zones of an account whose credential is in none", () =>
    Effect.gen(function* () {
      const people = yield* app.services;
      const [work, home] = [(yield* zone).id, (yield* zone).id];
      accounts = [{ name: "pier.example", credential: yield* tokenFor([], "a"), zones: onlyIn(work) }];
      expect(yield* people.places([work])).toMatchObject([{ key: "0" }]);
      expect(yield* people.places([home])).toEqual([]);
      const at = { service: "pier", key: "0" };
      expect(yield* people.search(at, "anna", [work])).toEqual([anna]);
      expect((yield* Effect.flip(people.search(at, "anna", [home]))).message).toBe("The account no longer exists");
    }),
  );

  it.effect("asks with an account that works where there is one", () =>
    Effect.gen(function* () {
      const { id } = yield* zone;
      const credential = yield* tokenFor([id], "a");
      accounts = [
        { name: "pier.example", credential, problem: "The token is not good any more" },
        { name: "pier.example", credential },
      ];
      const [place] = yield* (yield* app.services).places([id]);
      expect(place).toMatchObject({ service: "pier", serviceName: "Pier", key: "1", problem: null });
    }),
  );

  it.effect("says whom Loft is there, with the zones of the account", () =>
    Effect.gen(function* () {
      const people = yield* app.services;
      const [work, home] = [(yield* zone).id, (yield* zone).id];
      const credential = yield* tokenFor([work, home], "a");
      accounts = [
        { name: "pier.example", credential },
        { name: "other.example", credential },
      ];
      const own = (yield* people.own).filter(({ known: { service } }) => service === "pier");
      const seen = { own, zones: [work, home], names: yield* people.services };
      expect(seen.own).toEqual([{ known: anna, zoneIds: expect.arrayContaining(seen.zones) }]);
      expect(seen.names.get("pier")).toBe("Pier");
    }),
  );

  it.effect("remembers for a while how somebody is called, and asks each account until one knows them", () =>
    Effect.gen(function* () {
      const people = yield* app.services;
      const { id } = yield* zone;
      const credential = yield* tokenFor([id], "a");
      accounts = [
        { name: "pier.example", credential },
        { name: "other.example", credential },
      ];
      const who = { service: "pier", place: PIER, id: "7" };
      const twice = [yield* people.lookUp(who, [id]), yield* people.lookUp(who, [id])];
      const stranger = yield* people.lookUp({ ...who, id: "8" }, [id]);
      refusal = "It is closed";
      const unanswered = yield* people.lookUp({ ...who, id: "9" }, [id]);
      const seen = { twice, stranger, unanswered };
      expect(seen).toEqual({ twice: [anna, anna], stranger: undefined, unanswered: undefined });
      expect(asked).toEqual(["0 for 7", "0 for 8", "1 for 8", "0 for 9", "1 for 9"]);
    }),
  );

  it.effect("keeps names only of a service that lets it, and of one that does not run nothing but the ID", () =>
    Effect.gen(function* () {
      const { toKeep } = yield* app.services;
      const kept = yield* Effect.forEach(["pier", "quiet", "gone"], (service) => toKeep({ ...anna, service }));
      const { handle: _handle, name: _name, ...bare } = anna;
      expect(kept).toEqual([anna, { ...bare, service: "quiet" }, { ...bare, service: "gone" }]);
    }),
  );

  it.effect("knows people on GitHub by the ID that stays, in a search and by whom an agent has read of", () =>
    Effect.gen(function* () {
      const host = makeHost();
      host.say(2);
      const { url: address } = yield* startOutside(() => hostHandler(host));
      const people = yield* app.services;
      const { id, zoneId } = yield* working({ kinds: [] });
      const credential = yield* tokenFor([zoneId], "ann-token");
      yield* (yield* codingApp.services).accounts.add({ kind: ForgeKind.make("github"), address, credential });
      const [place] = yield* people.places([zoneId]);
      const before = host.requests.length;
      const read = yield* use(id, "pulls__read", { pull: `${address}/acme/app/pull/7` });
      const requests = host.requests.slice(before).map(({ path }) => path);
      const seen = {
        address,
        place,
        read,
        requests,
        found: place === undefined ? [] : yield* people.search(place, "ann", [zoneId]),
        called: yield* people.lookUp({ service: "github", place: address, id: "97" }, [zoneId]),
        elsewhere: yield* people.lookUp({ service: "github", place: "https://github.com", id: "97" }, [zoneId]),
      };
      const ann = { service: "github", place: seen.address, id: "97", handle: "ann", isBot: false };
      expect(seen.place).toMatchObject({ service: "github", serviceName: "GitHub", problem: null });
      expect(seen.found).toEqual([ann]);
      expect(seen.called).toEqual({ ...ann, name: "Ann Lee" });
      expect(seen.elsewhere).toBeUndefined();
      // They opened it, and wrote three comments.
      expect(seen.read.people).toEqual([{ ...ann, how: "seen" }]);
      expect(seen.read.text).not.toContain('"97"');
      expect(seen.requests.filter((path) => path.startsWith("/user"))).toEqual([]);
    }),
  );

  it.effect("gives a pull request to whom a link means, by the handle that they have now", () =>
    Effect.gen(function* () {
      const host = makeHost();
      const { url: address } = yield* startOutside(() => hostHandler(host));
      const { id, zoneId } = yield* working({ kinds: [] });
      const credential = yield* tokenFor([zoneId], "ann-token");
      yield* (yield* codingApp.services).accounts.add({ kind: ForgeKind.make("github"), address, credential });
      crew = { ann: [{ ...anna, service: "github", place: address, id: "97", handle: "ann-before" }], nils: [anna] };
      const give = (to: string) =>
        use(id, "pulls__update", { pull: `${address}/acme/app/pull/7`, assignees: { add: [to] } });
      const unknown = yield* give("loft:crew/person/nils");
      const given = yield* give("loft:crew/person/ann");
      expect(unknown).toMatchObject({ isError: true, text: expect.stringContaining("by their handle") });
      expect(host.assignees).toEqual(["ann"]);
      expect(JSON.parse(given.text)).toMatchObject({ assigned: ["ann"] });
      expect(given.people).toMatchObject([{ service: "github", id: "97", how: "given" }]);
    }),
  );

  it.effect("keeps only IDs where names may not be kept, and says whom an issue was given to", () =>
    Effect.gen(function* () {
      issues.set(12, anIssue(12, { author: known("bob"), assignees: [known("eve")] }));
      const { id } = yield* working({ kinds: ["tracker"] });
      const seen = {
        read: yield* use(id, "issues__read", { issue: "ABC-12" }),
        listed: yield* use(id, "issues__search", { text: "Task" }),
        assigned: yield* use(id, "issues__assign", { issue: "ABC-12", to: "dan" }),
        nobody: yield* use(id, "issues__assign", { issue: "ABC-12", to: "nobody" }),
        created: yield* use(id, "issues__create", { repository: "ABC", title: "One", body: "", assignees: ["eve"] }),
        moved: yield* ask(id, "issues__move", { issue: "ABC-12", to: "Done" }),
      };
      expect(seen.read.people).toEqual([met("bob", "seen"), met("eve", "seen")]);
      expect(seen.read.text).toContain('"by":"bob"');
      expect(seen.listed.people).toEqual([met("bob", "seen"), met("eve", "seen")]);
      expect(seen.assigned.people).toEqual([met("dan", "given")]);
      expect(seen.nobody.people).toBeUndefined();
      expect(seen.created.people).toEqual([met("eve", "given")]);
      expect(JSON.parse(seen.moved)).toEqual({ status: "Done" });
    }),
  );

  it.effect("names people in what goes to a service as they are called there now, and nobody who is not there", () =>
    Effect.gen(function* () {
      const { id, zoneId } = yield* working({ kinds: [] });
      accounts = [{ name: "pier.example", credential: yield* tokenFor([zoneId], "a") }];
      crew = {
        // The handle is from long ago, and may be somebody else's by now.
        anna: [{ ...anna, handle: "anna-before" }],
        nils: [{ ...anna, service: "jetty" }],
        gone: [{ ...anna, id: "404" }],
      };
      const text = `${link("Anna", "anna")}, ${link("Nils\\_B", "nils")} and ${link("Gone", "gone")}: see [@app#7](loft:coding/pull/7)`;
      yield* use(id, "crew__write", { text });
      const written = outgoing;
      expect(written).toEqual([String.raw`@anna, Nils\_B and Gone: see [@app#7](loft:coding/pull/7)`]);
    }),
  );

  it.effect("knows the same confirmed address again, and gives nobody the address", () =>
    Effect.gen(function* () {
      const people = yield* app.services;
      const { id: zoneId } = yield* zone;
      accounts = [{ name: "pier.example", credential: yield* tokenFor([zoneId], "a") }];
      addresses = { "1": "Anna@Pier.example", "2": " anna@pier.example ", "3": "nils@pier.example" };
      const marks = yield* Effect.forEach(["1", "2", "3", "4"], (id) =>
        people.addressMark({ service: "pier", place: PIER, id }, [zoneId]),
      );
      const [one, two, three, none] = marks;
      expect(one).toBeDefined();
      expect(two).toBe(one);
      expect(three).not.toBe(one);
      expect(none).toBeUndefined();
      expect(marks.join(" ")).not.toContain("pier.example");
    }),
  );
});
