import type { InstanceRef } from "@loft/domain/Equipment";
import { refOf } from "@loft/domain/Equipment";
import type { ProjectId } from "@loft/domain/Project";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Scope from "effect/Scope";

import { environmentMeant } from "../src/projects/environmentMeant.ts";
import { makeProjectsHere, RADIO } from "./support/kits/projectsHere.ts";

const REJECTED = { _tag: "Rejected", reason: { _tag: "OutsideZone" } };
const bringing = (ref: InstanceRef, word: "allow" | "ask" | "never") =>
  ({ thing: { _tag: "Equipment", ref }, word }) as const;

/** With the plugin that has the radios. */
const makeHere = Effect.gen(function* () {
  const here = yield* makeProjectsHere;
  yield* here.plugin;
  return here;
});

it.effect("lists to an agent what is on demand, and has it bring that in", () =>
  Effect.gen(function* () {
    const { zone, project, thread, radio, agent, playing, standings } = yield* makeHere;
    const zoneId = yield* zone;
    const [ref, broken] = [yield* radio("kitchen", [zoneId]), yield* radio("broken", [zoneId], "Its sign-in is over.")];
    const at = yield* thread((yield* project(zoneId)).id);
    const { list, equip } = yield* agent(at);
    const before = [yield* list, yield* playing(at)];
    const taken = yield* equip(ref);
    const again = yield* equip("kitchen");
    const wrong = yield* equip(broken);
    expect(before).toEqual([expect.stringContaining(`- \`${ref}\`: Radio, music`), []]);
    expect(taken).toEqual({ text: `${ref} is here: Radio, music.\n\nPlay with \`radio__play\`.`, isError: false });
    // It has it already, by its plain name too, and nobody is asked.
    expect(again.isError).toBe(false);
    expect(wrong.text).toContain("It does not work now: Its sign-in is over.");
    expect(yield* playing(at)).toEqual(["broken", "kitchen"]);
    expect(yield* standings(at.projectId, at.id)).toEqual({ [ref]: "here", [broken]: "here" });
  }),
);

it.effect("offers, names and brings in nothing of another zone", () =>
  Effect.gen(function* () {
    const { zone, project, thread, radio, environment, agent, equipment, standings } = yield* makeHere;
    const [mine, theirs] = [yield* zone, yield* zone];
    const elsewhere = [yield* radio("cellar", [theirs]), (yield* environment(theirs)).ref];
    const own = yield* radio("attic", [mine]);
    const at = yield* thread((yield* project(mine)).id);
    const { list, equip } = yield* agent(at);
    const listed = yield* list;
    const answers = yield* Effect.forEach([...elsewhere, refOf(RADIO, "nowhere")], (ref) =>
      Effect.map(equip(ref), ({ text }) => text.replaceAll(ref, "X")),
    );
    // By its plain name neither.
    const plain = yield* equip("cellar");
    const byHand = yield* Effect.forEach(elsewhere, (ref) => Effect.flip(equipment.bring(at.projectId, ref, "person")));
    expect(listed).toContain(own);
    for (const ref of elsewhere) {
      expect([listed, ...answers].join()).not.toContain(ref.slice(ref.indexOf("/") + 1));
    }
    // The same as for one that does not exist.
    expect(new Set(answers).size).toBe(1);
    expect(plain.text).toContain('There is no "cellar"');
    expect(plain.text.replace('"cellar"', "")).not.toContain("cellar");
    expect(byHand).toMatchObject([REJECTED, REJECTED]);
    expect(Object.keys(yield* standings(at.projectId))).toEqual([own]);
  }),
);

it.effect("neither lists nor names in one zone what is only in another, and brings none of that in", () =>
  Effect.gen(function* () {
    const { zone, project, projects, thread, radio, environment, agent, equipment, standings } = yield* makeHere;
    const [one, other] = [yield* zone, yield* zone];
    const [everywhere, near, far] = [
      yield* radio("hall", [one, other]),
      yield* radio("office", [one]),
      yield* radio("studio", [other]),
    ];
    const [env, strange] = [yield* environment(one), yield* environment(other)];
    const { id: projectId } = yield* project(one);
    const at = yield* thread(projectId);
    const working = yield* agent(at);
    const [listed, { text }] = [yield* working.list, yield* working.equip("nothing")];
    for (const told of [listed, text]) {
      expect(told).toContain(everywhere);
      expect(told).toContain(near);
      expect(told).toContain(env.ref);
      expect(told).not.toContain(far);
      expect(told).not.toContain(strange.ref);
    }
    expect(Object.keys(yield* standings(projectId, at.id))).not.toContain(far);
    // As of one that there is not.
    const [refused, missing] = [yield* working.equip(far), yield* working.equip("radio/gone")];
    expect(refused).toEqual({ ...missing, text: missing.text.replaceAll("radio/gone", far) });
    for (const threadId of [undefined, at.id]) {
      expect(yield* Effect.flip(equipment.bring(projectId, far, "person", threadId))).toMatchObject(REJECTED);
    }
    expect((yield* projects.get(projectId)).zoneId).toBe(one);
  }),
);

it.effect("goes by what policies say of what an agent may take, and asks the person first where they say so", () =>
  Effect.gen(function* () {
    const { zone, project, thread, radio, agent, sayPolicy, asked, answer, standings } = yield* makeHere;
    const zoneId = yield* zone;
    const [bath, garage, free, never] = [
      yield* radio("bath", [zoneId]),
      yield* radio("garage", [zoneId]),
      yield* radio("free", [zoneId]),
      yield* radio("never", [zoneId]),
    ];
    const { id: projectId } = yield* project(zoneId);
    const lines = [bringing(bath, "ask"), bringing(garage, "ask"), bringing(free, "allow"), bringing(never, "never")];
    yield* sayPolicy({ _tag: "Project", projectId }, ...lines);
    const at = yield* thread(projectId);
    const { list, equip } = yield* agent(at);
    const listed = yield* list;
    const came = [yield* equip(free), yield* equip(never)];
    const asking = Effect.fnUntraced(function* (ref: InstanceRef, how: "Approved" | "Declined") {
      const waiting = yield* Effect.forkChild(equip(ref, "To sing"), { startImmediately: true });
      const [request] = yield* asked(at.id);
      yield* answer(request, { _tag: how });
      return { ask: request?.ask, isError: (yield* Fiber.join(waiting)).isError };
    });
    const agreed = yield* asking(bath, "Approved");
    const declined = yield* asking(garage, "Declined");
    expect(listed).toContain(`${bath}\` (asks first)`);
    expect(listed).not.toContain(never);
    expect(came).toEqual([
      expect.objectContaining({ isError: false }),
      { isError: true, text: expect.stringMatching(/^There is no "radio\/never" for this conversation/) },
    ]);
    expect(agreed).toMatchObject({
      ask: {
        _tag: "Approval",
        action: { kind: "equipment.take", target: bath, detail: "To sing\n\nRadio: music" },
      },
      isError: false,
    });
    expect(declined.isError).toBe(true);
    expect(yield* standings(projectId, at.id)).toMatchObject({ [bath]: "here", [garage]: "demand", [free]: "here" });
    // It is the thread's alone.
    expect(yield* standings(projectId)).toMatchObject({ [bath]: "demand", [free]: "demand" });
  }),
);

it.effect("does not let an agent have what is Off or was sent away, but a person", () =>
  Effect.gen(function* () {
    const { zone, project, thread, radio, agent, equipment, playing } = yield* makeHere;
    const zoneId = yield* zone;
    const [off, on] = [yield* radio("shed", [zoneId]), yield* radio("porch", [zoneId])];
    const { id } = yield* project(zoneId, { settings: { equipment: { [off]: "off", [on]: "on" } } });
    const at = yield* thread(id);
    const { equip } = yield* agent(at);
    const first = [(yield* equip(off)).text, yield* playing(at)];
    yield* equipment.sendAway(id, on);
    const second = [(yield* equip(on)).text, yield* playing(at)];
    yield* equipment.bring(id, off, "person");
    expect(first).toEqual([expect.stringContaining('There is no "radio/shed"'), ["porch"]]);
    expect(second).toEqual([expect.stringContaining('There is no "radio/porch"'), []]);
    expect(yield* playing(at)).toEqual(["shed"]);
  }),
);

it.effect("takes from an agent what it took for as long as the level is Off", () =>
  Effect.gen(function* () {
    const { zone, project, thread, radio, agent, sayIn, playing } = yield* makeHere;
    const zoneId = yield* zone;
    const ref = yield* radio("loft", [zoneId]);
    const { id } = yield* project(zoneId);
    const at = yield* thread(id);
    yield* (yield* agent(at)).equip(ref);
    const taken = yield* playing(at);
    yield* sayIn(id, { equipment: { "*": "off" } });
    const off = yield* playing(at);
    yield* sayIn(id, {});
    expect([taken, off, yield* playing(at)]).toEqual([["loft"], [], ["loft"]]);
  }),
);

it.effect("tells an agent once of what people brought in and sent away, and how it is used", () =>
  Effect.gen(function* () {
    const { zone, project, thread, radio, agent, equipment } = yield* makeHere;
    const zoneId = yield* zone;
    const [garden, terrace] = [yield* radio("garden", [zoneId]), yield* radio("terrace", [zoneId])];
    const at = yield* thread((yield* project(zoneId)).id);
    const { news, equip } = yield* agent(at);
    const nothing = yield* news;
    yield* equipment.bring(at.projectId, garden, "person", at.id);
    const come = [yield* news, yield* news];
    yield* equipment.bring(at.projectId, terrace, "person");
    const more = yield* news;
    // It knows of what it took by itself.
    yield* equipment.sendAway(at.projectId, garden, at.id);
    const gone = [yield* news, yield* news];
    yield* equipment.bring(at.projectId, garden, "person", at.id);
    yield* equip(garden);
    expect([nothing, come[1], gone[1], yield* news]).toEqual([undefined, undefined, undefined, undefined]);
    expect(come[0]).toContain(`${garden} is here: Radio, music.`);
    expect(come[0]).toContain("Play with `radio__play`.");
    // The same words are not told twice.
    expect(more).toContain(`${terrace} is here`);
    expect(more).not.toContain("Play with");
    expect(gone[0]).toContain(`Not here any more: ${garden}.`);
  }),
);

it.effect("means the main one where nobody says which, and another one while that is not here", () =>
  Effect.gen(function* () {
    const { zone, project, projects, thread, radio, environment, equipment, playing, sayIn } = yield* makeHere;
    const zoneId = yield* zone;
    yield* radio("alpha", [zoneId]);
    const beta = yield* radio("beta", [zoneId]);
    const { id } = yield* project(zoneId, { settings: { equipment: { "radio/*": "on" }, mains: { radio: beta } } });
    const at = yield* thread(id);
    const both = yield* playing(at);
    yield* equipment.sendAway(id, beta);
    const left = yield* playing(at);
    const [first, second] = [yield* environment(zoneId), yield* environment(zoneId)];
    const meant = (name?: string) =>
      Effect.map(projects.equipped(id), (equipped) => environmentMeant(equipped, name)?.name);
    yield* projects.equip(id, { attach: [first.id] });
    const only = yield* meant();
    yield* projects.equip(id, { attach: [second.id] });
    const unsaid = [yield* meant(), yield* meant(first.name), yield* meant("none")];
    yield* sayIn(id, { mains: { env: second.ref } });
    expect([both, left]).toEqual([["beta", "alpha"], ["alpha"]]);
    expect([only, ...unsaid]).toEqual([first.name, undefined, first.name, undefined]);
    expect(yield* meant()).toBe(second.name);
  }),
);

it.effect("goes on with one under a new name, which no other one has", () =>
  Effect.gen(function* () {
    const { zone, project, projects, thread, radio, environment, equipment, standings } = yield* makeHere;
    const zoneId = yield* zone;
    const [ref, taken] = [yield* radio("old", [zoneId]), yield* radio("taken", [zoneId])];
    const env = yield* environment(zoneId);
    const settings = { equipment: { [ref]: "off" }, mains: { radio: ref } } as const;
    const { id } = yield* project(zoneId, { settings });
    const at = yield* thread(id);
    yield* equipment.bring(id, ref, "person", at.id);
    const refused = yield* Effect.forEach(
      [
        [ref, "taken"],
        [ref, "with space"],
        [env.ref, "nimbus"],
        [refOf(RADIO, "nowhere"), "else"],
      ] as const,
      ([one, name]) => Effect.map(Effect.flip(equipment.rename(one, name)), ({ message }) => message),
    );
    const next = yield* equipment.rename(ref, " new ");
    // The same request came twice.
    const again = yield* equipment.rename(ref, "new");
    expect(refused).toEqual([
      `${taken} already exists`,
      expect.stringContaining("A name has letters"),
      `${env.ref} gets no other name here`,
      expect.any(String),
    ]);
    expect([next, again]).toEqual(["radio/new", "radio/new"]);
    expect((yield* projects.get(id)).settings).toEqual({ equipment: { [next]: "off" }, mains: { radio: next } });
    expect(yield* standings(id, at.id)).toMatchObject({ [next]: "here", [taken]: "demand" });
  }),
);

it.effect("keeps what was said while the plugin is off, and has nothing of it for anybody", () =>
  Effect.gen(function* () {
    const { zone, project, radio, plugin, equipment, standings } = yield* makeProjectsHere;
    const running = yield* Scope.make();
    yield* Scope.provide(plugin, running);
    const zoneId = yield* zone;
    const ref = yield* radio("den", [zoneId]);
    const { id } = yield* project(zoneId);
    yield* equipment.bring(id, ref, "person");
    yield* Scope.close(running, Exit.void);
    const off = [yield* standings(id), (yield* Effect.flip(equipment.bring(id, ref, "person")))._tag];
    yield* plugin;
    expect(off).toEqual([{}, "NotFound"]);
    expect(yield* standings(id)).toEqual({ [ref]: "here" });
  }),
);

it.effect("offers once to keep for a project what people brought in three times", () =>
  Effect.gen(function* () {
    const { zone, project, thread, radio, equipment } = yield* makeHere;
    const zoneId = yield* zone;
    const [taken, wanted] = [yield* radio("taken", [zoneId]), yield* radio("wanted", [zoneId])];
    const { id: parentId } = yield* project(zoneId);
    const offers: Array<string | null> = [];
    let last: ProjectId = parentId;
    for (const isOfThread of [false, true, false]) {
      last = (yield* project(null, { parentId })).id;
      const at = yield* thread(last);
      yield* equipment.bring(last, wanted, "person", isOfThread ? at.id : undefined);
      // What agents take says nothing of what people want.
      yield* equipment.bring(last, taken, "agent");
      offers.push(yield* equipment.offer(last));
    }
    offers.push(yield* equipment.offer(parentId));
    yield* equipment.decline(parentId, wanted);
    expect(offers).toEqual([null, null, wanted, null]);
    expect(yield* equipment.offer(last)).toBeNull();
  }),
);

it.effect("has what one thread took for that thread and its subagents, until its project gets it", () =>
  Effect.gen(function* () {
    const { zone, project, projects, thread, radio, environment, equipment, standings } = yield* makeHere;
    const zoneId = yield* zone;
    const ref = yield* radio("given", [zoneId]);
    const env = yield* environment(zoneId);
    const { id } = yield* project(zoneId);
    const [first, beside] = [yield* thread(id), yield* thread(id)];
    const child = yield* thread(id, { parentId: first.id });
    const of = Effect.map(
      Effect.forEach([first.id, child.id, beside.id, undefined], (whose) => standings(id, whose)),
      (all) => all.map((one) => [one[ref], one[env.ref]]),
    );
    for (const one of [ref, env.ref]) {
      yield* equipment.bring(id, one, "person", first.id);
    }
    const before = [yield* of, (yield* projects.get(id)).environmentIds];
    for (const one of [ref, env.ref]) {
      yield* equipment.share(id, one, first.id);
    }
    const after = [yield* of, (yield* projects.get(id)).environmentIds];
    // It is the project's from now on, and goes from the thread with it.
    yield* equipment.sendAway(id, ref);
    const [mine, others] = [Array(2).fill("here"), Array(2).fill("demand")];
    expect(before).toEqual([[mine, mine, others, others], []]);
    expect(after).toEqual([[mine, mine, mine, mine], [env.id]]);
    expect((yield* standings(id, first.id))[ref]).toBe("away");
  }),
);

it.effect("lets one thread send away what its project has, for itself alone", () =>
  Effect.gen(function* () {
    const { zone, project, projects, thread, radio, environment, equipment, playing } = yield* makeHere;
    const zoneId = yield* zone;
    const [brought, on] = [yield* radio("loud", [zoneId]), yield* radio("usual", [zoneId])];
    const env = yield* environment(zoneId);
    const { id } = yield* project(zoneId, { settings: { equipment: { [on]: "on" } } });
    yield* projects.equip(id, { attach: [env.id] });
    yield* equipment.bring(id, brought, "person");
    const [first, beside] = [yield* thread(id), yield* thread(id)];
    for (const ref of [brought, on, env.ref]) {
      yield* equipment.sendAway(id, ref, first.id);
    }
    const has = Effect.fnUntraced(function* (at: typeof first) {
      const { environments } = yield* projects.equipped(id, at.id);
      return [yield* playing(at), environments.map(({ name }) => name)];
    });
    const seen = [yield* has(first), yield* has(beside)];
    yield* equipment.bring(id, env.ref, "person", first.id);
    expect(seen).toEqual([
      [[], []],
      [["loud", "usual"], [env.name]],
    ]);
    expect(yield* has(first)).toEqual([[], [env.name]]);
    expect((yield* projects.get(id)).environmentIds).toEqual([env.id]);
  }),
);

it.effect("has a thread that an agent has started elsewhere have what is here in its work, but for environments", () =>
  Effect.gen(function* () {
    const { zone, project, thread, radio, environment, equipment, playing, projects } = yield* makeHere;
    const [zoneId, other] = [yield* zone, yield* zone];
    const [mine, ofProject] = [yield* radio("mine", [zoneId]), yield* radio("wide", [zoneId, other])];
    const env = yield* environment(zoneId);
    const from = yield* project(zoneId);
    const began = yield* thread(from.id);
    yield* equipment.bring(from.id, mine, "person", began.id);
    yield* equipment.bring(from.id, ofProject, "person");
    yield* projects.equip(from.id, { attach: [env.id] });
    const [near, far] = [yield* project(zoneId), yield* project(other)];
    const has = Effect.fnUntraced(function* (projectId: ProjectId) {
      const at = yield* thread(projectId, { startedBy: began.id });
      const { environments } = yield* projects.equipped(projectId, at.id);
      return [yield* playing(at), environments.map(({ name }) => name)];
    });
    expect(yield* has(from.id)).toEqual([["mine", "wide"], [env.name]]);
    expect(yield* has(near.id)).toEqual([["mine", "wide"], []]);
    // Nothing of another zone comes along.
    expect(yield* has(far.id)).toEqual([["wide"], []]);
  }),
);
