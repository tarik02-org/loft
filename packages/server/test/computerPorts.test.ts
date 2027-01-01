import * as Bytes from "effect/Bytes";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import { expect, layer } from "@effect/vitest";

import { Catalog } from "../src/catalog/Catalog.ts";
import { EnvironmentPorts } from "../src/environments/EnvironmentPorts.ts";
import { linkedComputer } from "./support/fakes/linkedComputer.ts";
import { TerminalsHere } from "./support/kits/terminalsHere.ts";

/** As both sides have agreed: more is not sent before the other one has taken some. */
const WINDOW = 262_144;

type Linked = Effect.Success<ReturnType<typeof linkedComputer>>;
const connect = ({ environment }: Linked, port: number) =>
  Effect.flatMap(EnvironmentPorts, (ports) => ports.connect(environment, port));
/** Connects to a port on which somebody listens. */
const reached = Effect.fnUntraced(function* (computer: Linked, port: number) {
  const connecting = yield* Effect.forkScoped(connect(computer, port));
  const asked = yield* computer.take("port");
  const id = Number(asked["id"]);
  yield* computer.say({ type: "opened", id });
  return { id, asked: asked["port"], ...(yield* Fiber.join(connecting)) };
});
const text = (words: string) => new TextEncoder().encode(words);
const all = (output: Stream.Stream<Uint8Array, unknown>) =>
  Effect.map(Stream.runCollect(output), (pieces) => new TextDecoder().decode(Bytes.concat(pieces)));

layer(TerminalsHere, { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("passes bytes both ways, and is over once both sides have said all", () =>
    Effect.gen(function* () {
      const computer = yield* linkedComputer("both-ways", { ports: true });
      const { say, send, take, got, heard } = computer;
      yield* Effect.scoped(
        Effect.gen(function* () {
          const { id, asked, input, output } = yield* reached(computer, 5173);
          expect(asked).toBe(5173);
          yield* Stream.run(Stream.make(text("pi"), text("ng")), input);
          expect((yield* take("ended"))["id"]).toBe(id);
          expect(new TextDecoder().decode(got(id))).toBe("ping");
          // The other side goes on for as long as it has something to say.
          yield* send(id, text("po"));
          yield* send(id, text("ng"));
          yield* say({ type: "ended", id });
          expect(yield* all(output)).toBe("pong");
        }),
      );
      // Nobody is told of the end of what was over, and the next one has a number of its own.
      yield* reached(computer, 5174);
      expect(heard().filter((type) => type === "close")).toEqual([]);
    }),
  );

  it.effect("sends no more than the other side has room for", () =>
    Effect.gen(function* () {
      const computer = yield* linkedComputer("slow-reader", { ports: true });
      const { say, take, got, gets } = computer;
      const { id, input } = yield* reached(computer, 5173);
      yield* Effect.forkScoped(Stream.run(Stream.make(new Uint8Array(600_000)), input));
      yield* gets(id, WINDOW);
      yield* say({ type: "beat" });
      yield* take("beat");
      expect(got(id).length).toBe(WINDOW);
      yield* say({ type: "taken", id, bytes: 100_000 });
      yield* gets(id, 300_000);
      yield* say({ type: "beat" });
      yield* take("beat");
      expect(got(id).length).toBeLessThanOrEqual(WINDOW + 100_000);
      // From here on it takes all that has come, until there is no more.
      let taken = 100_000;
      while (got(id).length < 600_000) {
        const came = got(id).length;
        yield* say({ type: "taken", id, bytes: came - taken });
        taken = came;
        yield* gets(id, came + 1);
      }
      yield* take("ended");
      expect(got(id).length).toBe(600_000);
    }),
  );

  it.effect("tells what was taken, and ends one that sends more than there is room for", () =>
    Effect.gen(function* () {
      const computer = yield* linkedComputer("fast-writer", { ports: true });
      const { say, send, take } = computer;
      const { id, output } = yield* reached(computer, 5173);
      const reading = yield* Effect.forkScoped(all(output));
      let taken = 0;
      for (let sent = 0; sent < 4; sent += 1) {
        yield* send(id, new Uint8Array(WINDOW));
        while (taken < WINDOW * (sent + 1)) {
          taken += Number((yield* take("taken"))["bytes"]);
        }
      }
      yield* say({ type: "ended", id });
      expect((yield* Fiber.join(reading)).length).toBe(WINDOW * 4);

      const unread = yield* reached(computer, 5174);
      yield* send(unread.id, new Uint8Array(WINDOW));
      yield* send(unread.id, new Uint8Array(1));
      expect((yield* take("close"))["id"]).toBe(unread.id);
      expect(yield* Effect.flip(all(unread.output))).toMatchObject({ _tag: "PortLost" });
    }),
  );

  it.effect("ends what goes through a computer that was removed, on whichever server that was", () =>
    Effect.gen(function* () {
      const computer = yield* linkedComputer("stolen", { ports: true });
      const { output } = yield* reached(computer, 5173);
      const reading = yield* Effect.forkScoped(Effect.flip(all(output)));
      // It goes on as if nothing were, as somebody with a copy of its key would.
      yield* Effect.forkScoped(Effect.repeat(computer.say({ type: "beat" }), Schedule.spaced("2 seconds")));
      // Only the database tells of it, as when another server was asked.
      yield* (yield* Catalog).removeEnvironment(computer.environment.id);
      yield* computer.take("remove");
      const removed = yield* Clock.currentTimeMillis;
      expect(yield* Fiber.join(reading)).toMatchObject({ _tag: "PortLost" });
      // At once, and not only as Loft hangs up five seconds later.
      expect((yield* Clock.currentTimeMillis) - removed).toBeLessThan(4000);
      expect(yield* Effect.flip(Effect.scoped(connect(computer, 5174)))).toMatchObject({
        _tag: "EnvironmentUnavailable",
      });
      yield* computer.over;
    }),
  );

  it.effect("says why a port is not reached", () =>
    Effect.gen(function* () {
      const computer = yield* linkedComputer("closed-ports", { ports: true });
      const refusal = Effect.fnUntraced(function* (reason: string) {
        const connecting = yield* Effect.forkScoped(Effect.flip(Effect.scoped(connect(computer, 5432))));
        yield* computer.say({ type: "closed", id: (yield* computer.take("port"))["id"], reason });
        return yield* Fiber.join(connecting);
      });
      expect(yield* refusal("nobody")).toMatchObject({ _tag: "PortClosed", port: 5432 });
      expect(yield* refusal("forbidden")).toMatchObject({
        _tag: "EnvironmentUnavailable",
        reason: { _tag: "Unreachable" },
      });
      expect(yield* refusal("trouble")).toMatchObject({
        _tag: "EnvironmentUnavailable",
        reason: { _tag: "Unreachable" },
      });
      expect(yield* refusal("paused")).toMatchObject({ _tag: "EnvironmentUnavailable", reason: { _tag: "Away" } });

      // One that would pass over the word is not asked.
      const older = yield* linkedComputer("older");
      expect(yield* Effect.flip(Effect.scoped(connect(older, 5432)))).toMatchObject({
        _tag: "EnvironmentUnavailable",
        reason: { _tag: "Unreachable" },
      });
      expect(older.heard()).not.toContain("port");
    }),
  );

  it.effect("reaches other hosts from there, where the computer lets it", () =>
    Effect.gen(function* () {
      const computer = yield* linkedComputer("way-out", { ports: true, reaches: true });
      const { environment, say, send, take, got } = computer;
      const reach = Effect.flatMap(EnvironmentPorts, (ports) =>
        ports.reach(environment, { host: "wiki.example.com", port: 443 }),
      );
      const connecting = yield* Effect.forkScoped(reach);
      const { id, host, port } = yield* take("reach");
      expect({ host, port }).toEqual({ host: "wiki.example.com", port: 443 });
      const at = Number(id);
      yield* say({ type: "opened", id: at });
      const { input, output } = yield* Fiber.join(connecting);
      yield* Stream.run(Stream.make(text("ping")), input);
      yield* take("ended");
      expect(new TextDecoder().decode(got(at))).toBe("ping");
      yield* send(at, text("pong"));
      yield* say({ type: "ended", id: at });
      expect(yield* all(output)).toBe("pong");

      const refusal = Effect.fnUntraced(function* (reason: string) {
        const refused = yield* Effect.forkScoped(Effect.flip(Effect.scoped(reach)));
        yield* say({ type: "closed", id: (yield* take("reach"))["id"], reason });
        return yield* Fiber.join(refused);
      });
      expect(yield* refusal("nobody")).toMatchObject({
        _tag: "HostClosed",
        detail: "wiki.example.com:443 does not answer",
      });
      expect(yield* refusal("forbidden")).toMatchObject({
        _tag: "HostClosed",
        detail: expect.stringContaining("loft link allow wiki.example.com"),
      });
      expect(yield* refusal("paused")).toMatchObject({ _tag: "EnvironmentUnavailable", reason: { _tag: "Away" } });

      // One that would pass over the word is not asked.
      const older = yield* linkedComputer("older-way", { ports: true });
      const { reach: through } = yield* EnvironmentPorts;
      const refused = yield* Effect.flip(Effect.scoped(through(older.environment, { host: "a.example", port: 80 })));
      expect(refused).toMatchObject({ _tag: "EnvironmentUnavailable", detail: "it needs a newer Loft Link" });
      expect(older.heard()).not.toContain("reach");
    }),
  );

  it.effect("breaks off with the computer, and is closed by who leaves", () =>
    Effect.gen(function* () {
      const computer = yield* linkedComputer("goes-away", { ports: true });
      const left = yield* Effect.scoped(reached(computer, 5173));
      expect((yield* computer.take("close"))["id"]).toBe(left.id);

      const { id, input, output } = yield* reached(computer, 5173);
      yield* computer.send(id, text("half"));
      const writing = yield* Effect.forkScoped(Effect.flip(Stream.run(Stream.make(new Uint8Array(600_000)), input)));
      yield* computer.gets(id, WINDOW);
      yield* computer.hangUp;
      expect(yield* Fiber.join(writing)).toMatchObject({ _tag: "PortLost" });
      expect(yield* Effect.flip(all(output))).toMatchObject({ _tag: "PortLost" });
    }),
  );
});
