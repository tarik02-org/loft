// @module-tag database
import type { Machine } from "@loft/domain/Machine";
import type { SaveTemplate } from "@loft/domain/Template";
import { waitUntil } from "@loft/domain/testing/waiting";
import { NO_ZONE, onlyIn } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import { expect, it } from "@effect/vitest";

import { cookieOf, makeMachine, PASSWORD } from "./support/loft/apiServer.ts";
import { forFile } from "./support/forFile.ts";

const machine = await forFile(makeMachine);

it.live("lets a person say what machines are made of, make one, put it to sleep and delete it", () =>
  Effect.gen(function* () {
    const server = yield* machine.start();
    const setup = yield* server.request("POST /api/auth/setup", {
      body: { secret: server.setupSecret(), password: PASSWORD },
    });
    const headers = { cookie: cookieOf(setup) };
    const loft = yield* server.loft(headers);

    /** The only machine there is, once it is in a state; without one, once there is none. */
    const until = (state?: Machine["state"]) =>
      loft["machines.list"]().pipe(
        Effect.map(([only]) => only),
        waitUntil(`the machine to be ${state ?? "gone"}`, (found) => found?.state === state),
      );

    const provider = yield* loft["machines.providers"]().pipe(Effect.flatMap(([one]) => Effect.fromNullishOr(one)));
    const zones = yield* loft["zones.list"]();
    const wanted = {
      name: "node",
      provider: provider.id,
      image: "node:26",
      cpus: 1,
      memoryMb: 512,
      setup: "",
      folders: ["~/work"],
      retention: {},
      zones: onlyIn(...zones.map(({ id }) => id)),
    } satisfies SaveTemplate;
    const template = yield* loft["machines.createTemplate"](wanted);
    const twice = yield* Effect.flip(loft["machines.createTemplate"](wanted));
    // As a script may send it: the client of here would not.
    const wrong = yield* server.request("POST /api/rpc", {
      headers,
      body: { tag: "machines.createTemplate", payload: { ...wanted, name: "other", image: "--privileged" } },
    });
    const small = yield* Effect.flip(
      loft["machines.createTemplate"]({ ...wanted, name: "small", growsTo: { cpus: 2, memoryMb: 256 } }),
    );
    const made = yield* loft["machines.create"]({ templateId: template.id, projectId: null });
    const awake = yield* until("hot");
    const { id: environmentId, ...saved } = made;
    const other = yield* Effect.flip(
      loft["environments.update"]({ environmentId, ...saved, target: { _tag: "Local" } }),
    );
    const renamed = yield* loft["environments.update"]({ environmentId, ...saved, name: "builder" });
    const duplicate = yield* Effect.flip(
      loft["machines.create"]({ templateId: template.id, projectId: null, name: "builder" }),
    );
    yield* loft["machines.update"]({ environmentId, wanted: "cold" });
    const asleep = yield* until("cold");
    const looked = yield* Effect.flip(loft["environments.status"]({ environmentId }));
    yield* loft["environments.remove"]({ environmentId });
    yield* until();
    const left = [yield* loft["machines.list"](), yield* loft["environments.list"]()];
    const named = yield* loft["machines.create"]({ templateId: template.id, projectId: null, name: "custom-box" });
    yield* loft["environments.remove"]({ environmentId: named.id });
    yield* until();
    const again = yield* loft["environments.create"]({
      name: "builder",
      target: { _tag: "Ssh", host: "nimbus" },
      zones: NO_ZONE,
    });
    yield* server.stop;

    expect(template).toMatchObject({ name: "node" });
    expect(twice).toMatchObject({ _tag: "Rejected", reason: "NameTaken" });
    expect(JSON.parse(wrong.text)).toMatchObject({ exit: { _tag: "Failure" } });
    expect(wrong.text).toContain("image");
    expect(small).toMatchObject({ _tag: "Rejected", detail: expect.stringContaining("less memory than it has") });
    expect(made.name).toMatch(/^node-[0-9a-f]{4}$/);
    expect(made.target).toEqual({ _tag: "Made", templateId: template.id });
    // Nobody's thread would take it along.
    expect(awake).toMatchObject({ state: "hot", wanted: "hot", kept: true, keepsPrograms: true });
    expect(other).toMatchObject({ _tag: "Rejected", reason: "Invalid" });
    expect(renamed).toMatchObject({
      name: "builder",
      target: { _tag: "Made", templateId: template.id, isNamed: true },
    });
    expect(duplicate).toMatchObject({ _tag: "Rejected", reason: "NameTaken" });
    expect(asleep).toMatchObject({ state: "cold", next: { state: "archived" } });
    expect(looked).toMatchObject({ _tag: "EnvironmentUnavailable", reason: "Asleep" });
    expect(left).toEqual([[], []]);
    expect(named).toMatchObject({
      name: "custom-box",
      target: { _tag: "Made", templateId: template.id, isNamed: true },
    });
    // The name is free again.
    expect(again).toMatchObject({ name: "builder" });
  }),
);
