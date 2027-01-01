// @module-tag database
import { waitUntil } from "@loft/domain/testing/waiting";
import type { ThreadId } from "@loft/domain/Thread";
import type { Settings } from "@loft/domain/Settings";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { SaidByHand } from "../src/access/SaidByHand.ts";
import { Requests } from "../src/access/Requests.ts";
import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Machines } from "../src/machines/Machines.ts";
import { MachineTemplates } from "../src/machines/MachineTemplates.ts";
import { Projects } from "../src/projects/Projects.ts";
import { Threads } from "../src/threads/Threads.ts";
import { makeGateway } from "./support/kits/modelKit.ts";
import { approved, inProject } from "./support/longer.ts";
import { environment, quiet, say, settled, start, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, resultOf } from "./support/plain.ts";
import { endMachines, bringProvider, folders, template } from "./support/kits/machinery.ts";
import { save, textOf, WITH_MEMORY, remembering } from "./support/kits/memoryKit.ts";
import { configure } from "./support/saidSettings.ts";
import { EVERYTHING, projectSays } from "./support/policies.ts";

endMachines();

const make = (name: string, settings: Settings) =>
  Effect.flatMap(Projects, (projects) => projects.make({ parentId: null, name, settings }));

const search = (at: { readonly id: ThreadId }) => textOf(at, "memory_search", {});

layer(LoftTest({ plugins: WITH_MEMORY }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("shows what a parent remembers to all inside, and has a child remember there for those beside it", () =>
    Effect.gen(function* () {
      const projects = yield* Projects;
      const [{ id: here }, { id: there }] = [yield* zone, yield* zone];
      const parent = yield* projects.make({ parentId: null, zoneId: here, name: "Meridian", settings: {} });
      const [first, second] = [yield* thread([], parent.id), yield* thread([], parent.id)];
      const deeper = yield* thread([], first.projectId);
      const saved = yield* save(first, "decided");
      yield* save(first, "only-here", { scope: "project" });
      const elsewhere = yield* save(deeper, "far", { scope: "parent", of: "Meridian" });
      const [beside, inside, stranger] = [yield* search(second), yield* search(deeper), yield* search(yield* thread())];

      // They stay in the zone where they were remembered.
      yield* projects.enter(parent.id, there);
      const later = yield* search(second);
      yield* projects.enter(parent.id, here);
      const memories = yield* remembering;
      const undone = (yield* memories.history).find(({ message }) => message === "Save decided");
      if (undone !== undefined) {
        yield* memories.undo(undone.id);
      }
      const seen = { saved, elsewhere, beside, inside, stranger, later, left: yield* search(second) };
      expect(seen.saved).toContain("[project Meridian] decided");
      expect(seen.elsewhere).toContain("[project Meridian] far");
      expect(seen.beside).toContain("decided");
      expect(seen.beside).not.toContain("only-here");
      expect(seen.inside).toContain("[project test] only-here");
      expect(seen.stranger).toBe("No memory.");
      expect(seen.later).toBe("No memory.");
      expect(seen.left).toContain("far");
      expect(seen.left).not.toContain("decided");
    }),
  );

  it.effect("makes a sandbox from the template of a parent, which stays in the project that it was made for", () =>
    Effect.gen(function* () {
      const projects = yield* Projects;
      const of = yield* folders();
      yield* bringProvider(of);
      const { id: zoneId } = yield* zone;
      yield* template(of, [zoneId]);
      const box = yield* template(of, [zoneId]);
      const parent = yield* projects.make({
        parentId: null,
        zoneId,
        name: "Boxed",
        settings: { machines: { atOnce: 50 } },
      });
      yield* projectSays(parent.id, ...EVERYTHING);
      const create = call("create_environment", { reason: "To run the tests" });
      const [one, other] = [yield* thread([], parent.id), yield* thread([], parent.id)];
      const unsaid = resultOf(yield* say(one.id, create));
      yield* configure(parent.id, { settings: { ...parent.settings, template: box.id } });
      const made = resultOf(yield* say(one.id, create));
      const [sandbox] = (yield* projects.equipped(one.projectId, one.id)).environments.map(({ id }) => id);
      const shared = (yield* projects.get(one.projectId)).environmentIds;
      const taken = yield* Effect.flip(
        projects.equip(other.projectId, { attach: sandbox === undefined ? [] : [sandbox] }),
      );
      const inParent = (yield* projects.get(parent.id)).environmentIds;
      yield* (yield* MachineTemplates).remove(box.id);
      const { settings } = yield* projects.get(parent.id);
      const count = (yield* (yield* Machines).list).filter(({ projectId }) => projectId === one.projectId).length;
      const seen = { box, unsaid, made, taken, shared, inParent, template: settings.template, count };
      expect(seen.unsaid).toMatchObject({ isError: true });
      expect(seen.made).toMatchObject({ isError: false });
      expect(seen.made?.text).toContain(`${seen.box.name}-`);
      expect(seen.taken).toMatchObject({ _tag: "Rejected", reason: { _tag: "InUse" } });
      // The agent made it for its task, so it is the thread's.
      expect(seen.shared).toEqual([]);
      expect(seen.inParent).toEqual([]);
      expect(seen.template).toBeUndefined();
      expect(seen.count).toBe(1);
    }),
  );

  it.effect(
    "tells agents what they are inside of, what the work is about and what is said for it, the narrowest last",
    () =>
      Effect.gen(function* () {
        const { model, lastPrompt } = yield* makeGateway;
        const projects = yield* Projects;
        const top = yield* make("Meridian", {
          instructions: "Use tabs.",
          repositories: ["https://github.com/acme/meridian"],
        });
        const billing = yield* projects.make({
          parentId: top.id,
          name: "Billing",
          settings: { instructions: "Use spaces." },
        });
        const started = yield* (yield* Threads).start("user", {
          place: { parentId: billing.id, environmentIds: [] },
          model,
          effort: null,
          title: "Fix it",
          // Other than its title, or a model is asked for a better one, and maybe last.
          message: { text: "The bill is wrong", attachmentIds: [] },
        });
        yield* (yield* AgentRunner).wake(started.id);
        yield* settled(started.id, 0);
        const prompt = yield* lastPrompt;
        expect(prompt).toContain("The project is Fix it, inside Billing, inside Meridian.");
        expect(prompt).toContain("- https://github.com/acme/meridian");
        expect(prompt).toContain("the later one counts");
        expect(prompt.indexOf("# Instructions: project Meridian")).toBeGreaterThan(-1);
        expect(prompt.indexOf("# Instructions: project Billing")).toBeGreaterThan(
          prompt.indexOf("# Instructions: project Meridian"),
        );
        expect(prompt).toContain("`start_project` when");
      }),
  );

  it.effect("allows for longer where an answer says, if the thread is inside that, and nowhere else", () =>
    Effect.gen(function* () {
      const projects = yield* Projects;
      const { id: zoneId } = yield* zone;
      const parent = yield* projects.make({ parentId: null, zoneId, name: "p", settings: {} });
      const stranger = yield* projects.make({ parentId: null, zoneId, name: "s", settings: {} });
      const [near, far] = [yield* environment(zoneId), yield* environment(zoneId)];
      const { id } = yield* thread([], parent.id);
      const requests = yield* Requests;
      const allow = Effect.fnUntraced(function* (name: string, projectId: typeof parent.id) {
        yield* start(id, call("equip", { what: `env/${name}`, why: "To see" }));
        const open = Effect.map(requests.ofThread(id), (all) => all.find(({ answer }) => answer === null));
        const asked = yield* open.pipe(
          waitUntil(`a question of thread ${id}`, (one) => one !== undefined),
          Effect.flatMap(Effect.fromNullishOr),
        );
        yield* requests.answer(asked.id, yield* approved(asked, { place: inProject(projectId) }));
        yield* quiet(id, 0);
      });
      yield* allow(near.name, parent.id);
      yield* allow(far.name, stranger.id);
      const kept = (yield* (yield* SaidByHand).list).filter(
        ({ thing }) => thing._tag === "Equipment" && [near, far].some(({ name }) => thing.ref === `env/${name}`),
      );
      expect(kept).toMatchObject([
        { thing: { ref: `env/${near.name}` }, place: { _tag: "Project", projectId: parent.id }, endsAt: null },
      ]);
      expect(kept).toHaveLength(1);
    }),
  );
});
