import * as NodeSocketServer from "@effect/platform-node/NodeSocketServer";
import { expect, layer } from "@effect/vitest";
import * as Bytes from "effect/Bytes";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import { Hosts } from "../src/server/Hosts.ts";
import { makeWaysOut } from "../src/server/waysOut.ts";
import { hasSshd, sshdHere } from "../src/testing/sshdHere.ts";
import { HostsHere, kept, PIER, wanted } from "./hostsHere.ts";
import { onlyIn } from "@loft/domain/Zones";

/** Says to whoever connects what they said, until they have said all. */
const echoes = Effect.gen(function* () {
  const { address, run } = yield* NodeSocketServer.make({ host: "127.0.0.1", port: 0, allowHalfOpen: true });
  yield* run((socket) =>
    Effect.gen(function* () {
      const { pull } = yield* socket.reader;
      const { writeAll } = yield* socket.writer;
      return yield* Effect.forever(Effect.flatMap(pull, writeAll));
    }).pipe(Effect.scoped, Effect.ignore),
  ).pipe(Effect.forkScoped);
  return address._tag === "UnixPathAddress" ? 0 : address.port;
});

layer(HostsHere, { excludeTestServices: true, timeout: "1 minute" })("ways out through hosts", (it) => {
  it.effect("are all hosts, and say of which nobody has trusted the key", () =>
    Effect.gen(function* () {
      const { save, trust } = yield* Hosts;
      const { list } = yield* makeWaysOut();
      const gate = yield* save(wanted("way-gate"));
      const behind = yield* save(wanted("way-behind", { jumpIds: [gate.id] }));
      yield* trust(behind.id, "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIP9TuQL0ulDCYPCW4");
      const whyNot = "Nobody has trusted its key yet";
      const mine = Effect.map(list, (all) => all.filter(({ name }) => name.startsWith("way-")));
      expect(yield* mine).toEqual([
        { row: behind.id, name: "way-behind", zones: onlyIn(PIER), whyNot },
        { row: gate.id, name: "way-gate", zones: onlyIn(PIER), whyNot },
      ]);
      yield* trust(gate.id, "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIP9TuQL0ulDCYPCW4");
      expect((yield* mine).map((one) => one.whyNot)).toEqual([null, null]);
    }),
  );

  it.effect.skipIf(!hasSshd)("reach what the host reaches, both ways, and say what does not answer there", () =>
    Effect.gen(function* () {
      const { save, trust } = yield* Hosts;
      const { connect } = yield* makeWaysOut();
      const { agent, key, port, user } = yield* sshdHere();
      const credential = kept("way-key", { kind: "ssh", agent });
      const { id } = yield* save(wanted("through", { address: "127.0.0.1", user, port, credential }));
      const to = { host: "localhost", port: yield* echoes };
      expect((yield* Effect.flip(Effect.scoped(connect(id, to)))).message).toContain("isn't trusted yet");
      yield* trust(id, key);
      const sent = Uint8Array.from({ length: 3_000_000 }, (_, index) => index % 251);
      const came = yield* Effect.scoped(
        Effect.gen(function* () {
          const { input, output } = yield* connect(id, to);
          yield* Effect.forkScoped(Stream.run(Stream.succeed(sent), input));
          return Bytes.concat(yield* Stream.runCollect(output));
        }),
      );
      expect(Buffer.compare(came, sent)).toBe(0);
      for (const [host, away] of [
        ["localhost", 1],
        ["nowhere.invalid", 443],
      ] as const) {
        expect(yield* Effect.flip(Effect.scoped(connect(id, { host, port: away })))).toMatchObject({
          _tag: "HostClosed",
          detail: `${host}:${away} does not answer`,
        });
      }
      const gone = yield* save(wanted("way-gone", { address: "127.0.0.1", user, port: 1, credential }));
      yield* trust(gone.id, key);
      expect((yield* Effect.flip(Effect.scoped(connect(gone.id, to)))).message).toMatch(/^it can't be reached: /);
    }).pipe(Effect.scoped),
  );
});
