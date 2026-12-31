import { CallId } from "@loft/domain/CallId";
import { CredentialRef } from "@loft/domain/Credential";
import { atAddress, placeOf, McpServerName } from "@loft/domain/McpServer";
import type { McpServer } from "@loft/domain/McpServer";
import type { ThreadId } from "@loft/domain/Thread";
import type { ZoneId } from "@loft/domain/Zone";
import { NO_ZONE, onlyIn } from "@loft/domain/Zones";
import type { McpWaiting } from "@loft/mcp/McpConnection";
import { expect, layer } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";

import { McpRegistry } from "../../../src/mcp/McpRegistry.ts";
import type { McpNeeded, McpSeen } from "../../../src/mcp/McpRegistry.ts";
import { SentCalls } from "../../../src/mcp/SentCalls.ts";

/** Zones that servers are in, and threads that call them. */
export class McpGround extends Context.Service<
  McpGround,
  { readonly zone: Effect.Effect<ZoneId>; readonly thread: Effect.Effect<ThreadId> }
>()("@loft/server/test/McpGround") {}

let made = 0;
export const serverIn = (zoneIds: ReadonlyArray<ZoneId> = [], more: Partial<McpServer> = {}): McpServer => {
  const name = McpServerName.make(`well${(made += 1)}`);
  return {
    name,
    title: name,
    at: atAddress(`https://${name}.example/mcp`),
    signIn: { _tag: "None" },
    zones: onlyIn(...zoneIds),
    ...more,
  };
};
export const SEEN: McpSeen = {
  title: "Well",
  version: "1",
  instructions: "Look first.",
  tools: [
    {
      name: "draw",
      title: "Draw water",
      description: "",
      inputSchema: { type: "object" },
      hints: { isReadOnly: false, isDestructive: null, isIdempotent: true },
    },
  ],
  leftOut: ["pour"],
};
const NEEDED: McpNeeded = { reason: "Scope", scope: "wells", resourceMetadataUrl: null };
const WAITING: McpWaiting = {
  requestState: "the server's own",
  isRefusal: false,
  asks: [{ key: "sure", ask: { _tag: "Visit", from: "well", message: "Look", url: "https://well.example" } }],
};

/** What the registry of servers and the memory of calls promise, wherever they keep them. */
export const mcpStoresContract = <E>(where: Layer.Layer<McpRegistry | SentCalls | McpGround, E>) => {
  layer(where)("a registry of MCP servers", (it) => {
    it.effect("has each under its name, with its zones", () =>
      Effect.gen(function* () {
        const [registry, ground] = [yield* McpRegistry, yield* McpGround];
        const zones = [yield* ground.zone, yield* ground.zone];
        const [one, other] = [serverIn(zones), serverIn()];
        const newId = "00000000-0000-4000-8000-000000000007";
        yield* registry.create(one, { level: null }, newId);
        yield* registry.create(other, { level: null });
        const again = yield* Effect.flip(
          registry.create({ ...one, at: atAddress("https://another.example") }, { level: null }),
        );
        const ours = (yield* registry.list).filter(({ name }) => name === one.name || name === other.name);
        const kept = { ...one, zones: onlyIn(...zones.toSorted()) };
        expect(ours.toSorted((a, b) => a.name.length - b.name.length || (a.name < b.name ? -1 : 1))).toEqual([
          kept,
          other,
        ]);
        expect(yield* registry.get(one.name)).toEqual(kept);
        expect((yield* registry.madeAs(newId))?.name).toBe(one.name);
        expect(yield* registry.madeAs("00000000-0000-4000-8000-000000000008")).toBeUndefined();
        expect(again).toMatchObject({ reason: "NameTaken" });
        yield* registry.remove(one.name);
        expect(yield* Effect.flip(registry.get(one.name))).toMatchObject({ _tag: "NotFound", id: one.name });
        expect(yield* Effect.flip(registry.save(one))).toMatchObject({ _tag: "NotFound", id: one.name });
      }),
    );

    it.effect("has a title beside the name, which may change while all else stays", () =>
      Effect.gen(function* () {
        const registry = yield* McpRegistry;
        const server = serverIn([], { title: "Сільпо" });
        yield* registry.create(server, { level: null });
        yield* registry.see(server, SEEN);
        expect(yield* registry.get(server.name)).toEqual(server);
        const called = { ...server, title: "Сільпо, доставка" };
        yield* registry.save(called);
        expect(yield* registry.get(server.name)).toEqual(called);
        expect(yield* registry.seen(server.name)).toEqual(SEEN);
      }),
    );

    it.effect("remembers what a server said and asked for, until it is another one", () =>
      Effect.gen(function* () {
        const registry = yield* McpRegistry;
        const server = serverIn();
        yield* registry.create(server, { level: null });
        const fresh = [yield* registry.seen(server.name), yield* registry.needed(server)];
        yield* registry.see(server, SEEN);
        yield* registry.need(server, NEEDED);
        const known = [yield* registry.seen(server.name), yield* registry.needed(server)];
        const whole = (yield* registry.all).find(({ name }) => name === server.name);
        // The same address: what it said still holds, and that it wants a sign-in is tried anew.
        yield* registry.save({ ...server, at: atAddress(placeOf(server.at), true) });
        const saved = [yield* registry.seen(server.name), yield* registry.needed(server)];
        const moved = { ...server, at: atAddress("https://elsewhere.example/mcp") };
        yield* registry.save(moved);
        // What the one before still says is not of this one.
        yield* registry.see(server, SEEN);
        yield* registry.need(server, NEEDED);
        expect(fresh).toEqual([null, null]);
        expect(known).toEqual([SEEN, NEEDED]);
        expect(whole).toEqual({ ...server, seen: SEEN, needed: NEEDED });
        expect(saved).toEqual([SEEN, null]);
        expect([yield* registry.seen(server.name), yield* registry.needed(moved)]).toEqual([null, null]);
      }),
    );

    it.effect("changes the sign-in of a server alone, and only while it is at the address that this was made for", () =>
      Effect.gen(function* () {
        const registry = yield* McpRegistry;
        const before = serverIn();
        const signIn = { _tag: "Credential", ref: CredentialRef.make("loft/key") } as const;
        yield* registry.create(before, { level: null });
        // The person has changed it since.
        const now = { ...before, at: atAddress("https://other.example.com/mcp", true) };
        yield* registry.save(now);
        yield* registry.need(now, NEEDED);
        const late = [yield* registry.setSignIn(before, signIn), yield* registry.get(before.name)];
        const done = yield* registry.setSignIn(now, signIn);
        const users = (yield* registry.credentialUsers).filter(({ name }) => name === before.name);
        expect(late).toEqual([false, now]);
        expect(done).toBe(true);
        expect(yield* registry.get(before.name)).toEqual({ ...now, signIn });
        expect(yield* registry.needed(now)).toBeNull();
        expect(users).toEqual([
          { name: before.name, title: before.title, ref: signIn.ref, zones: NO_ZONE, isSignIn: false, needed: null },
        ]);
      }),
    );
  });

  layer(where)("a memory of calls that went out", (it) => {
    it.effect("knows of each how far it got, until it is over", () =>
      Effect.gen(function* () {
        const calls = yield* SentCalls;
        const threadId = yield* (yield* McpGround).thread;
        const call = { threadId, callId: CallId.make("a") };
        const fresh = yield* calls.state(call);
        yield* calls.sent(call);
        const out = yield* calls.state(call);
        yield* calls.refused(call);
        const refused = yield* calls.state(call);
        yield* calls.sent(call);
        yield* calls.asked(call, WAITING);
        const asked = yield* calls.state(call);
        yield* calls.sent(call);
        const again = yield* calls.state(call);
        const other = yield* calls.state({ threadId, callId: CallId.make("b") });
        yield* calls.ended(call);
        const nothing = { isLost: false, round: 0, waiting: null };
        expect([fresh, refused, other, yield* calls.state(call)]).toEqual([nothing, nothing, nothing, nothing]);
        expect(out).toEqual({ ...nothing, isLost: true });
        expect(asked).toEqual({ isLost: false, round: 1, waiting: WAITING });
        expect(again).toEqual({ isLost: true, round: 1, waiting: WAITING });
      }),
    );

    it.effect("keeps what the calls of a script answered, and hides in them what is to be hidden", () =>
      Effect.gen(function* () {
        const calls = yield* SentCalls;
        const ground = yield* McpGround;
        const [threadId, elsewhere] = [yield* ground.thread, yield* ground.thread];
        const at = (callId: string, of = threadId) => ({ threadId: of, callId: CallId.make(callId) });
        for (const call of [at("s"), at("s/1"), at("s/2"), at("s/3"), at("st/1"), at("s/1", elsewhere)]) {
          yield* calls.sent(call);
        }
        for (const call of [at("s/1"), at("s/2"), at("st/1"), at("s/1", elsewhere)]) {
          yield* calls.answered(call, `secret of ${call.callId}`);
        }
        yield* calls.hide(at("s"), (output) => output.replace("secret", "***"));
        const outputs = yield* calls.outputs(at("s"));
        const others = [yield* calls.outputs(at("st")), yield* calls.outputs(at("s", elsewhere))];
        yield* calls.ended(at("s"));
        expect(outputs).toEqual(
          new Map([
            ["s/1", "*** of s/1"],
            ["s/2", "*** of s/2"],
          ]),
        );
        expect(others).toEqual([new Map([["st/1", "secret of st/1"]]), new Map([["s/1", "secret of s/1"]])]);
        expect((yield* calls.outputs(at("s"))).size).toBe(0);
        expect((yield* calls.state(at("s/3"))).isLost).toBe(false);
        expect((yield* calls.outputs(at("st"))).size).toBe(1);
      }),
    );
  });
};
