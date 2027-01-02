// @module-tag database
import { CallId } from "@loft/domain/CallId";
import { ModelId } from "@loft/domain/Model";
import { onlyIn } from "@loft/domain/Zones";
import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Catalog } from "../src/catalog/Catalog.ts";
import { makeUsualModel } from "../src/plugins/usualModel.ts";
import { Profiles } from "../src/profiles/Profiles.ts";
import { Threads } from "../src/threads/Threads.ts";
import { Usages } from "../src/usage/Usages.ts";
import { say, settled } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, resultOf } from "./support/plain.ts";
import { PI, profile, provide, startWith } from "./support/kits/modelKit.ts";
import { saveSettings } from "./support/saidSettings.ts";
import { itemsOf, projectIn } from "./support/threads.ts";

const choices = (items: ReadonlyArray<Thread.Item>) =>
  items.flatMap(({ content }) => (content._tag === "Choice" ? [content] : []));

// What threads make of a profile. The service itself is in `profiles.test.ts`.
layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("limits profiles and their names to the zones and project trees in which they are offered", () =>
    Effect.gen(function* () {
      const catalog = yield* Catalog;
      const profiles = yield* Profiles;
      const home = yield* catalog.createZone({ name: "Home models", settings: {} });
      const work = yield* catalog.createZone({ name: "Work models", settings: {} });
      const parent = yield* projectIn(home.id);
      const child = yield* projectIn(null, { parentId: parent.id });
      const other = yield* projectIn(home.id);
      const model = ModelId.make("demo/echo");
      const local = yield* profile({ name: "Local", model, projectId: parent.id });
      const here = { profile: local.id };
      const elsewhere = { projectId: other.id };
      const refused = yield* Effect.flip(startWith(here, "hello", elsewhere));
      expect(refused).toMatchObject({ _tag: "NotFound" });
      const started = yield* startWith(here, "hello", { projectId: child.id });
      expect(started.profile?.id).toBe(local.id);
      yield* startWith(model, "hello", elsewhere);
      const usual = yield* makeUsualModel();
      expect((yield* usual(other.id)).model).toEqual(model);

      yield* profile({ name: "local", model, ...elsewhere });
      const away = yield* profile({ name: "LOCAL", model, zones: onlyIn(work.id) });
      expect(away.zones).toEqual(onlyIn(work.id));
      const both = { ...away, zones: onlyIn(home.id, work.id) };
      expect(yield* Effect.flip(profiles.update(away.id, both))).toMatchObject({ reason: { _tag: "NameTaken" } });
      expect(yield* Effect.flip(profile({ name: "local", model, projectId: child.id }))).toMatchObject({
        reason: { _tag: "NameTaken" },
      });
      expect(yield* Effect.flip(profile({ name: "local", model, zones: onlyIn(work.id) }))).toMatchObject({
        reason: { _tag: "NameTaken" },
      });
      expect(yield* Effect.flip(profile({ name: "LOCAL", model }))).toMatchObject({ reason: { _tag: "NameTaken" } });
      expect((yield* profiles.list).find(({ id }) => id === away.id)?.zones).toEqual(onlyIn(work.id));
    }),
  );

  it.effect("leaves threads outside a narrowed profile with the last setup they could use", () =>
    Effect.gen(function* () {
      const model = ModelId.make("demo/echo");
      const { id, ...old } = yield* profile({ name: "Shared", model });
      const one = yield* startWith({ profile: id });
      const two = yield* startWith({ profile: id });
      const threads = yield* Threads;
      yield* (yield* Profiles).update(id, { ...old, name: "Private", projectId: one.projectId });
      expect((yield* threads.get(one.id)).profile).toEqual({ id, name: "Private" });
      expect((yield* threads.get(two.id)).profile).toEqual({ id: null, name: "Shared" });
    }),
  );

  it.effect("works with a profile as it is now, from the next message on, and the timeline says so", () =>
    Effect.gen(function* () {
      const { apis, model } = yield* provide({ "claude-one": {}, "claude-two": { window: 100_000 } });
      const { id: chosen, ...made } = yield* profile({ model: model("claude-one"), name: "Careful" });
      const { id, ...first } = yield* startWith({ profile: chosen });
      const profiles = yield* Profiles;
      const threads = yield* Threads;
      yield* profiles.update(chosen, {
        ...made,
        model: model("claude-two"),
        effort: "low",
        compactAt: { _tag: "Percent", percent: 50 },
      });
      const between = { thread: yield* threads.get(id), choices: choices(yield* itemsOf(id)) };
      yield* say(id, "again");
      const { compactsAt } = yield* (yield* Usages).thread(id);
      // Something that is no model or effort.
      yield* profiles.update(chosen, { ...made, model: model("claude-two"), effort: "low", maxSteps: 7 });
      yield* say(id, "once more");
      yield* say(id, "and the same");
      const seen = {
        first,
        between,
        compactsAt,
        asked: apis.asked.map((one) => one.model),
        after: choices(yield* itemsOf(id)),
        names: { one: model("claude-one"), two: model("claude-two") },
      };
      expect(seen.first).toMatchObject({ model: seen.names.one, engine: PI, profile: { name: "Careful" } });
      expect(seen.between.thread).toMatchObject({ model: seen.names.two, effort: "low" });
      expect(seen.between.choices).toEqual([]);
      expect(seen.asked).toEqual(["claude-one", "claude-two", "claude-two", "claude-two"]);
      expect(seen.compactsAt).toBe(50_000);
      const said = { _tag: "Choice", engine: PI, model: seen.names.two, effort: "low", profile: "Careful" };
      expect(seen.after).toEqual([said, said]);
    }),
  );

  it.effect("goes on with what it had when its profile is deleted, and leaves it when a model is chosen by hand", () =>
    Effect.gen(function* () {
      const { apis, model } = yield* provide({ "claude-kept": {}, "claude-plain": {} });
      const { id: chosen } = yield* profile({
        model: model("claude-kept"),
        name: "Short",
        maxSteps: 1,
        options: { temperature: 0.1 },
      });
      const { id } = yield* startWith({ profile: chosen });
      yield* (yield* Profiles).remove(chosen);
      const threads = yield* Threads;
      const orphan = yield* threads.get(id);
      const items = yield* say(id, "LOOP");
      const plain = yield* threads.update(id, { model: model("claude-plain") });
      yield* say(id, "ENOUGH");
      const last = choices(yield* itemsOf(id));
      const seen = {
        orphan,
        items,
        plain,
        last,
        asked: apis.asked.map(({ model: name, body }) => [name, body["temperature"]]),
      };
      expect(seen.orphan.profile).toEqual({ id: null, name: "Short" });
      // One round of calls was all that it allowed, and still is.
      expect(seen.items.filter(({ content }) => content._tag === "ToolResult")).toHaveLength(1);
      expect(seen.plain.profile).toBeUndefined();
      expect(seen.asked).toEqual([
        ["claude-kept", 0.1],
        ["claude-kept", 0.1],
        ["claude-plain", undefined],
      ]);
      // The deletion itself changes nothing, so nothing is said of it.
      expect(seen.last).toHaveLength(1);
      expect(seen.last[0]?.profile).toBeUndefined();
    }),
  );

  it.effect("refuses a profile whose provider is turned off there, and says which", () =>
    Effect.gen(function* () {
      const { model, name } = yield* provide({ "claude-a": {} });
      const catalog = yield* Catalog;
      const threads = yield* Threads;
      const strict = yield* catalog.createZone({
        name: `strict ${name}`,
        settings: { providers: { [name]: false } },
      });
      const project = yield* projectIn(strict.id, { name: `strict ${name}` });
      const place = { parentId: project.id, environmentIds: [] };
      const { id: allowed, ...said } = yield* profile({ model: ModelId.make("demo/echo"), name: `Moves ${name}` });
      const refused = yield* Effect.flip(
        startWith({ profile: (yield* profile({ model: model("claude-a"), name: `Off ${name}` })).id }, "hi", place),
      );
      // One that moves to such a provider stops its threads there with the next message, and nothing before.
      const { id } = yield* startWith({ profile: allowed }, "hi", place);
      yield* (yield* Profiles).update(allowed, { ...said, model: model("claude-a") });
      const later = yield* Effect.flip(threads.enqueue(id, { source: "user", text: "and now?" }));
      const seen = { name, refused, later };
      expect(seen.refused).toMatchObject({ _tag: "Rejected", reason: { _tag: "TurnedOff" } });
      expect(seen.refused.message).toBe(
        `The profile “Off ${seen.name}” uses a model of ${seen.name}, and those are turned off by the zone strict ${seen.name}. Choose another profile or model.`,
      );
      expect(seen.later.message).toContain(`The profile “Moves ${seen.name}”`);
    }),
  );

  it.effect(
    "gives subagents the profile that the settings say, or that of their parent where that one is gone or off",
    () =>
      Effect.gen(function* () {
        const { model } = yield* provide({ "claude-main": {}, "claude-sub": {} });
        const catalog = yield* Catalog;
        const profiles = yield* Profiles;
        const main = yield* profile({ model: model("claude-main"), name: "Main" });
        const sub = yield* profile({ model: model("claude-sub"), name: "Sub", effort: "low" });
        const { id: parentId } = yield* startWith({ profile: main.id });
        const threads = yield* Threads;
        const child = (callId: string) =>
          threads.createChild({ parentId, callId: CallId.make(callId), title: "t", task: "t" });
        const before = yield* catalog.settings;
        yield* saveSettings({ ...before, subagentModel: { profile: sub.id } });
        const configured = yield* child("a");
        yield* profiles.remove(sub.id);
        const gone = yield* child("b");
        yield* saveSettings(before);
        const seen = { configured, gone, names: { main: model("claude-main"), sub: model("claude-sub") } };
        expect(seen.configured).toMatchObject({ model: seen.names.sub, effort: "low", profile: { name: "Sub" } });
        expect(seen.gone).toMatchObject({ model: seen.names.main, profile: { name: "Main" } });
      }),
  );

  it.effect("keeps a profile in a fork, and offers agents no profile as a model", () =>
    Effect.gen(function* () {
      const { model } = yield* provide({ "claude-f": {} });
      const { id: chosen } = yield* profile({ model: model("claude-f"), name: "Forked" });
      const { id, items } = yield* startWith({ profile: chosen });
      const fork = yield* (yield* Threads).fork(id, items.at(-1)?.position ?? 0);
      const { id: demo } = yield* startWith(ModelId.make("demo/echo"));
      const refused = resultOf(yield* say(demo, call("delegate", { title: "t", task: "t", model: chosen })));
      const seen = { fork, refused, chosen };
      expect(seen.fork.profile).toEqual({ id: seen.chosen, name: "Forked" });
      expect(seen.refused).toMatchObject({ isError: true });
    }),
  );

  it.effect("has an edited message answered with the profile that was chosen since", () =>
    Effect.gen(function* () {
      const { apis, model } = yield* provide({ "claude-first": {}, "claude-again": {} });
      const { id: chosen } = yield* profile({ model: model("claude-again"), name: "Again", effort: "low" });
      const { id, items } = yield* startWith(model("claude-first"), "the same words");
      const position = items.find(({ content }) => content._tag === "User")?.position ?? 0;
      const threads = yield* Threads;
      yield* threads.update(id, { model: { profile: chosen }, effort: null });
      yield* threads.edit(id, { position, message: { text: "other words", attachmentIds: [] } });
      yield* (yield* AgentRunner).wake(id);
      yield* settled(id, items.at(-1)?.position ?? 0);
      const seen = {
        thread: yield* threads.get(id),
        asked: apis.asked.map((one) => [
          one.model,
          one.text.includes("the same words"),
          one.text.includes("other words"),
        ]),
      };
      expect(seen.thread).toMatchObject({ effort: "low", profile: { name: "Again" } });
      expect(seen.asked).toEqual([
        ["claude-first", true, false],
        ["claude-again", false, true],
      ]);
    }),
  );
});
