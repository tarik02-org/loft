import { expect, it } from "@effect/vitest";
import * as ByteSource from "@loft/utils/ByteSource";
import * as Effect from "effect/Effect";

import { ANNA } from "../src/testing/quay.ts";
import { reply } from "./chatHost.ts";
import { notesIn, said, saidIn, together } from "./chatSteps.ts";

// Files that an agent sends: where they go, what is asked before, and that none goes twice or halfway.

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52]);
const bytes = (text: string) => ByteSource.fromBytes(new TextEncoder().encode(text));
/** As large as it says, with nothing to read: whoever would read it fails. */
const ofSize = (size: number): ByteSource.ByteSource => ({ ...bytes("begins"), size });
const MB = 1024 * 1024;

/** The person has asked for something at the pier. */
const desk = Effect.gen(function* () {
  const here = yield* together();
  const { chat, quay, pier, threadId } = here;
  chat.sendable.set("out/tides.png", ByteSource.fromBytes(PNG));
  chat.sendable.set("out/tides.csv", bytes("six,seven"));
  yield* quay.says(pier.place, "Send me the tides");
  yield* chat.heardBy("Send me the tides");
  const send = (input: object, callId?: string) =>
    chat.calls(threadId, "send_files", { to: pier.name, files: [{ path: "out/tides.csv" }], ...input }, callId);
  const there = Effect.map(saidIn(quay, pier.place), (all) =>
    all
      .slice(1)
      .map(({ text, attachments }) => [text, attachments.map(({ name, contentType }) => [name, contentType])]),
  );
  return { ...here, send, there };
});

it.effect("sends several files with what is said of them, once the person knows which and where", () =>
  Effect.gen(function* () {
    const { chat, quay, pier, threadId, send, there } = yield* desk;
    const files = [{ path: "out/tides.png" }, { at: "nimbus", path: "out/tides.csv" }];
    const { asked, said: told } = yield* send({ files, text: "For **today**" });
    expect(asked).toMatchObject([
      {
        about: "tides.png (16 B), tides.csv (9 B)",
        detail: "For **today**",
        target: expect.any(String),
        pictures: [{ name: "tides.png", file: { path: "out/tides.png" } }],
      },
    ]);
    expect(asked[0]).toMatchObject({ isAnswer: true });
    expect(asked[0]).not.toHaveProperty("doubt");
    expect(told).toBe(`Sent to "${pier.name}": tides.png, tides.csv.`);
    expect(yield* there).toEqual([
      [
        "For **today**",
        [
          ["tides.png", "image/png"],
          ["tides.csv", "text/csv"],
        ],
      ],
    ]);
    // For the person, as the row of the call is folded.
    expect(yield* chat.movesIn(threadId)).toEqual([`Sent to ${asked[0]?.target}: tides.png (16 B), tides.csv (9 B)`]);
    // Whoever asked has an answer by it, so the agent is not reminded of one.
    yield* chat.answers(threadId, "Only for Loft");
    yield* said(chat, quay, pier.place, 2);
    expect(yield* notesIn(chat, threadId)).toEqual([]);
  }),
);

it.effect("goes only where a reply may go", () =>
  Effect.gen(function* () {
    const { chat, quay, dock, pier, threadId, send, there } = yield* desk;
    expect((yield* send({ to: "nowhere" })).said).toContain('no place "nowhere"');
    yield* chat.answers(threadId, reply(pier.name, "Done"));
    yield* said(chat, quay, pier.place, 2);
    yield* quay.says(pier.place, "Send them to the dock", { by: ANNA });
    yield* chat.heardBy("Send them to the dock");
    const { said: told } = yield* send({ to: dock.name });
    expect(told).toContain("only the person you work for can have you write elsewhere");
    expect(yield* saidIn(quay, dock.place)).toHaveLength(1);
    expect(yield* there).toEqual([["Done", []]]);
  }),
);

it.effect("is an answer for somebody else too, and says so to the person where they want to be asked", () =>
  Effect.gen(function* () {
    const { chat, quay, pier, threadId, send } = yield* desk;
    yield* chat.answers(threadId, reply(pier.name, "Done"));
    yield* said(chat, quay, pier.place, 2);
    yield* quay.says(pier.place, "And for me?", { by: ANNA });
    yield* chat.heardBy("And for me?");
    const { asked } = yield* send({});
    expect(asked).toMatchObject([{ isAnswer: true, doubt: expect.stringContaining("Somebody other than you") }]);
    expect(asked[0]).not.toHaveProperty("isForPerson");
  }),
);

it.effect("says by name and size what is too large, before anything is there", () =>
  Effect.gen(function* () {
    const { chat, send, there } = yield* desk;
    chat.sendable.set("film.mp4", ofSize(51 * MB));
    chat.sendable.set("half.mp4", ofSize(30 * MB));
    chat.sendable.set("other.mp4", ofSize(30 * MB));
    chat.sendable.set("none.txt", ofSize(0));
    const files = (...paths: ReadonlyArray<string>) => send({ files: paths.map((path) => ({ path })) });
    expect((yield* files("out/tides.csv", "film.mp4")).said).toMatch(/film\.mp4 \(51 MB\).*Nothing was sent/);
    expect((yield* files("half.mp4", "other.mp4")).said).toContain("half.mp4 (30 MB), other.mp4 (30 MB)");
    expect((yield* files("out/tides.csv", "none.txt")).said).toContain("none.txt is empty");
    expect((yield* files("out/tides.csv", "gone.txt")).said).toContain("No file gone.txt");
    expect(yield* there).toEqual([]);
  }),
);

it.effect("tells what is not there where the service does not take it, and has it sent again by nobody else", () =>
  Effect.gen(function* () {
    const { chat, quay, threadId, send, there } = yield* desk;
    yield* quay.away(true);
    expect((yield* send({})).said).toBe("Not sent: tides.csv. The service takes nothing now. Try it later.");
    expect(yield* chat.movesIn(threadId)).toEqual([]);
    yield* quay.away(false);
    // Another server looks for what is left to be said.
    yield* chat.stop;
    yield* chat.start();
    expect(yield* there).toEqual([]);
    expect((yield* send({})).said).toContain("Sent to");
    yield* chat.kill;
    yield* chat.start();
    expect(yield* there).toEqual([["", [["tides.csv", "text/csv"]]]]);
  }),
);
