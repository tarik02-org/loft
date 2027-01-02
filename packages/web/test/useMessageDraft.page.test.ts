import { draw } from "./draw.ts";

import { setSignedIn } from "@loft/client/connection/client";
import { runIn } from "@loft/client/connection/place";
import type { Place } from "@loft/client/connection/place";
import { CredentialRef } from "@loft/domain/Credential";
import { documentOf } from "@loft/domain/documentOf";
import { renderMention } from "@loft/domain/Mention";
import { RepositoryId } from "@loft/domain/Repository";
import type { ViewNews, ViewValue } from "@loft/domain/View";
import { waitUntil } from "@loft/domain/testing/waiting";
import { ViewsContext } from "@loft/plugin/host/clientContexts";
import * as Effect from "effect/Effect";
import { createElement } from "react";
import { flushSync } from "react-dom";
import { afterEach, beforeAll, expect, it, vi } from "vite-plus/test";

import { makePage } from "../src/connection/page.ts";
import type { MessageDraft } from "@loft/client/message/drafts";
import { holdValue } from "@loft/client/message/messageSecrets";
import { uploadsHere } from "@loft/client/message/uploads";
import { useMessageDraft } from "@loft/client/message/useMessageDraft";
import { makeViewStore } from "@loft/client/views/viewStore";

const typeOf = (name: string) => (name.endsWith(".png") ? "image/png" : "text/plain");

/** A file on its way: the test says when the server has it. */
const sending: Array<{ readonly name: string; readonly finish: (status?: number) => void }> = [];
const resumable: Place["resumable"] = (_path, { name }) =>
  Effect.succeed({
    send: () =>
      Effect.callback((resume) => {
        sending.push({
          name,
          finish: (status = 200) => {
            resume(
              Effect.succeed(
                status === 200 ? { _tag: "Kept", id: `id of ${name}` } : { _tag: "Refused", status, says: "No room" },
              ),
            );
          },
        });
      }),
    forget: Effect.void,
  });
const finish = (name: string, status?: number) => {
  sending.findLast((one) => one.name === name)?.finish(status);
};

beforeAll(() => {
  // Or the page would look for a server.
  setSignedIn(false);
  runIn({ ...makePage(), resumable });
});
afterEach(() => {
  sending.length = 0;
  isReleased = false;
  vi.restoreAllMocks();
});

/** Whether agents lose a file that is taken out of a message. */
let isReleased = false;

/** What the server keeps for pages, one after another. */
const makeServer = () => {
  const saved = new Map<string, ViewValue>();
  let last = 0;
  const saidNext = () => {
    last += 1;
    return last;
  };
  const openPage = () => {
    const page: { hear?: (news: ViewNews) => void } = {};
    const seen = { isForgotten: false };
    const store = makeViewStore(
      null,
      {
        watch: (_owner, onNews) => {
          page.hear = onNews;
          onNews({ isAll: true, at: saidNext(), values: [...saved.values()] });
          return () => undefined;
        },
        save: (_owner, values) =>
          Effect.sync(() => {
            for (const value of values) {
              saved.set(value.key, value);
            }
            return { at: saidNext(), otherwise: [] };
          }),
        keep: () => undefined,
        outlives: () => true,
        takeKept: () => [],
      },
      () => {
        seen.isForgotten = true;
      },
    );
    const close = store.open(() => undefined);
    /** Goes to a thread, and writes in the field there. */
    const goTo = (name: string) => {
      const shows: Array<MessageDraft["document"]> = [];
      const editor = {
        current: {
          show: (next: Parameters<typeof shows.push>[0] | undefined) => shows.push(next ?? null),
          leaveOut: () => undefined,
        },
      };
      let message: ReturnType<typeof useMessageDraft> | undefined;
      const Field = () => {
        message = useMessageDraft({
          name,
          begins: undefined,
          editor,
          release: (_file, onReleased) => {
            if (isReleased) {
              onReleased();
            }
          },
        });
        return null;
      };
      const { leave } = draw(
        createElement(
          ViewsContext,
          { value: { place: store, person: store, tab: "", path: [] } },
          createElement(Field),
        ),
      );
      const now = () => {
        if (message === undefined) {
          throw new Error("The field is not there");
        }
        return message;
      };
      return {
        now,
        /** What was put into the field from outside. */
        shows,
        leave,
        act: (change: (message: ReturnType<typeof useMessageDraft>) => void) => {
          flushSync(() => {
            change(now());
          });
        },
      };
    };
    return {
      goTo,
      close,
      seen,
      tell: (value: ViewValue) => page.hear?.({ isAll: false, at: saidNext(), values: [value] }),
    };
  };
  return { openPage, saved };
};

const text = (words: string): NonNullable<MessageDraft["document"]> => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text: words }] }],
});
const file = (name: string) => new File(["x"], name, { type: typeOf(name) });
const until = <A>(what: string, look: () => A, isSo: (found: A) => boolean) =>
  Effect.runPromise(waitUntil(what, isSo)(Effect.sync(look)));

const COMMENT = {
  key: "l",
  _tag: "Lines",
  of: { _tag: "Repository", id: RepositoryId.make("r"), since: "commit" },
  path: "a.ts",
  first: { side: "new", number: 3 },
  last: { side: "new", number: 3 },
  lines: [{ old: null, new: 3, text: "const a = 1;" }],
  count: 1,
  above: [],
  below: [],
  comment: "rename it",
} as const;
const MORE = {
  citations: [{ key: "c", id: "t/42/text/0-18", label: "use the second one", comment: "why?" }],
  lineComments: [COMMENT],
  secrets: [
    { _tag: "Stored", key: "s", ref: CredentialRef.make("loft/deploy"), kind: "ssh" },
    { _tag: "New", key: "n", name: "token", kind: "secret", zones: null },
  ],
} as const satisfies Partial<MessageDraft>;

it("has all that was with a message after another thread and a reload, and the value of a secret nowhere", async () => {
  const server = makeServer();
  const page = server.openPage();
  const first = page.goTo("thread a");
  holdValue("n", { _tag: "Secret", value: "never-kept-81kQ" });
  first.act(({ write, change, add }) => {
    write(text("Look at this"));
    change((current) => ({ ...current, ...MORE }));
    add([file("notes.txt")]);
  });
  finish("notes.txt");
  await until(
    "the file is with the message",
    () => first.now().draft?.files.length,
    (count) => count === 1,
  );
  first.leave();

  const other = page.goTo("thread b");
  expect(other.now().draft).toBeUndefined();
  other.act(({ write }) => {
    write(text("Something else"));
  });
  other.leave();
  page.close();
  await until(
    "both are saved",
    () => server.saved.size,
    (count) => count === 2,
  );
  expect([...server.saved.values()].map(({ value }) => value).join("\n")).not.toContain("never-kept");

  const again = server.openPage().goTo("thread a").now();
  expect(again.draft).toEqual({
    document: text("Look at this"),
    files: [
      { id: "id of notes.txt", name: "notes.txt", mimeType: "text/plain", size: 1, key: expect.any(String) as string },
    ],
    ...MORE,
  });
  expect(again.files).toMatchObject([{ name: "notes.txt", state: { _tag: "Done" } }]);
});

it("keeps a file that is on its way while another page writes on", async () => {
  const server = makeServer();
  const page = server.openPage();
  const { now, act, shows } = page.goTo("thread");
  act(({ add }) => {
    add([file("slow.txt")]);
  });
  await until(
    "the other page can know of it",
    () => server.saved.size,
    (count) => count === 1,
  );
  flushSync(() => {
    page.tell({ tab: "", key: "draft/thread", value: JSON.stringify({ document: text("from there"), files: [] }) });
  });
  expect(shows).toEqual([text("from there")]);
  expect(now().files).toMatchObject([{ name: "slow.txt", state: { _tag: "Uploading" } }]);
  finish("slow.txt");
  await until(
    "the file is with the message",
    () => now().draft?.files.length,
    (count) => count === 1,
  );
  expect(now().draft).toMatchObject({ document: text("from there"), files: [{ name: "slow.txt" }] });
  expect(now().files).toHaveLength(1);
});

it("puts nothing into the field that is there already, or the caret would be lost", () => {
  const page = makeServer().openPage();
  const { act, shows } = page.goTo("thread");
  act(({ write }) => {
    write(text("one"));
  });
  act(({ change }) => {
    change((current) => ({ ...current, ...MORE }));
  });
  expect(shows).toEqual([]);
  act(({ change }) => {
    change(() => ({ document: null, files: [] }));
  });
  expect(shows).toEqual([null]);
});

it("leaves out a file that was taken away while it was on its way", async () => {
  const { now, act } = makeServer().openPage().goTo("thread");
  act(({ add }) => {
    add([file("wrong.txt"), file("right.txt")]);
  });
  act(({ files, removeFile }) => {
    for (const one of files.filter(({ name }) => name === "wrong.txt")) {
      removeFile(one);
    }
  });
  finish("wrong.txt");
  finish("right.txt");
  await until(
    "the other one is there",
    () => now().draft?.files.length,
    (count) => count === 1,
  );
  expect(now().files.map(({ name }) => name)).toEqual(["right.txt"]);
});

it("keeps files in the order in which they were added, also where the second is done first", async () => {
  const page = makeServer().openPage();
  const { now, act, leave } = page.goTo("thread");
  act(({ add }) => {
    add([file("first.txt"), file("second.txt")]);
  });
  finish("second.txt");
  await until(
    "the second is with the message",
    () => now().draft?.files.length,
    (count) => count === 1,
  );
  finish("first.txt");
  await until(
    "both are",
    () => now().draft?.files.length,
    (count) => count === 2,
  );
  leave();
  const { files } = page.goTo("thread").now();
  expect(files.map(({ name }) => name)).toEqual(["first.txt", "second.txt"]);
});

it("goes on with a file when one leaves the thread and its project, and has it there with what was written since", async () => {
  const server = makeServer();
  const page = server.openPage();
  const first = page.goTo("thread");
  first.act(({ write, add }) => {
    write(text("one"));
    add([file("slow.txt")]);
  });
  first.leave();
  page.close();
  await until(
    "the text is saved",
    () => server.saved.size,
    (count) => count === 1,
  );
  // Or who comes back would write into another copy, and the file would come with the text from before.
  expect(page.seen.isForgotten).toBe(false);
  expect(uploadsHere.isBusy()).toBe(true);

  const again = page.goTo("thread");
  expect(again.now().files).toMatchObject([{ name: "slow.txt", state: { _tag: "Uploading" } }]);
  again.act(({ write }) => {
    write(text("one and two"));
  });
  again.leave();
  finish("slow.txt");
  await until(
    "nothing is on its way",
    () => uploadsHere.isBusy(),
    (isBusy) => !isBusy,
  );
  await until(
    "all is saved",
    () => page.seen.isForgotten,
    (isForgotten) => isForgotten,
  );
  expect(server.openPage().goTo("thread").now().draft).toMatchObject({
    document: text("one and two"),
    files: [{ name: "slow.txt" }],
  });
});

it("says of a file that was cut off by a reload that it is not there, and has it once it was added again", async () => {
  const server = makeServer();
  const first = server.openPage().goTo("cut off");
  first.act(({ add }) => {
    add([file("tides.txt")]);
  });
  await until(
    "the draft is saved",
    () => server.saved.size,
    (count) => count === 1,
  );

  // What the page before this one sends does not come any more.
  const { now, act } = server.openPage().goTo("cut off");
  expect(now().files).toMatchObject([{ name: "tides.txt", state: { _tag: "Failed" } }]);
  sending.length = 0;
  act(({ add }) => {
    add([file("tides.txt")]);
  });
  expect(now().files).toMatchObject([{ name: "tides.txt", state: { _tag: "Uploading" } }]);
  finish("tides.txt");
  await until(
    "it is there",
    () => now().files.map(({ state }) => state._tag),
    (states) => states.length === 1 && states[0] === "Done",
  );
  expect(server.openPage().goTo("cut off").now().draft).toEqual({
    document: null,
    files: [expect.objectContaining({ name: "tides.txt" })],
  });
  first.act(({ discard }) => {
    discard();
  });
});

it("lets go of a file that was cut off once it is taken away", async () => {
  const server = makeServer();
  const first = server.openPage().goTo("taken away");
  first.act(({ add }) => {
    add([file("tides.txt")]);
  });
  await until(
    "the draft is saved",
    () => server.saved.size,
    (count) => count === 1,
  );
  const { now, act } = server.openPage().goTo("taken away");
  act(({ files: [lost], removeFile }) => {
    if (lost !== undefined) {
      removeFile(lost);
    }
  });
  expect([now().draft, now().files]).toEqual([undefined, []]);
  first.act(({ discard }) => {
    discard();
  });
});

it("shows a file that failed while nobody looked, until it is taken away", async () => {
  const page = makeServer().openPage();
  const first = page.goTo("thread");
  first.act(({ add }) => {
    add([file("large.txt")]);
  });
  first.leave();
  page.close();
  finish("large.txt", 507);
  await until(
    "nothing is on its way",
    () => uploadsHere.isBusy(),
    (isBusy) => !isBusy,
  );
  const { now, act } = page.goTo("thread");
  expect(now().files).toMatchObject([{ name: "large.txt", state: { _tag: "Failed", reason: "No room" } }]);
  act(({ files: [failed], removeFile }) => {
    if (failed !== undefined) {
      removeFile(failed);
    }
  });
  expect(now().files).toEqual([]);
});

it("brings no file into a message that was let go of", async () => {
  const { now, act } = makeServer().openPage().goTo("edit");
  act(({ add, write }) => {
    write(text("never mind"));
    add([file("late.txt")]);
  });
  act(({ discard }) => {
    discard();
  });
  expect(uploadsHere.isBusy()).toBe(false);
  finish("late.txt");
  await Promise.resolve();
  expect([now().draft, now().files]).toEqual([undefined, []]);
});

it("keeps an image in the browser only until the server's can be shown, or it is taken away", async () => {
  const kept = new Set<string>();
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
    const address = `blob:${crypto.randomUUID()}`;
    kept.add(address);
    return address;
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation((address) => {
    kept.delete(address);
  });
  const { now, act } = makeServer().openPage().goTo("images");
  act(({ add }) => {
    add([file("one.png"), file("two.png"), file("three.png")]);
  });
  // Each is shown from the browser until then.
  expect(now().files.map(({ preview }) => preview)).toEqual([...kept]);
  expect(kept.size).toBe(3);
  finish("one.png");
  await until(
    "the first is there",
    () => now().files[0],
    (first) => first?.state._tag === "Done",
  );
  expect(now().files[0]?.preview).toBeUndefined();
  expect([...kept]).toEqual(now().files.flatMap(({ preview }) => preview ?? []));
  expect(kept.size).toBe(2);
  act(({ files: [, second], removeFile }) => {
    if (second !== undefined) {
      removeFile(second);
    }
  });
  expect(kept.size).toBe(1);
  act(({ discard }) => {
    discard();
  });
  expect(kept.size).toBe(0);
});

/** A text that speaks of files, by what the draft calls them. */
const speaksOf = (...files: ReadonlyArray<{ readonly id: string; readonly name: string }>) =>
  documentOf(["See", ...files.map(({ id, name }) => renderMention({ kind: "attachment", id, label: name }))].join(" "));
type Field = ReturnType<ReturnType<ReturnType<typeof makeServer>["openPage"]>["goTo"]>;
/** Adds files to a message and speaks of them there. */
const put = ({ act, now }: Field, ...names: ReadonlyArray<string>) => {
  act(({ add }) => {
    add(names.map(file));
  });
  const { files } = now();
  act(({ write }) => {
    write(speaksOf(...files));
  });
  return files;
};
const states = ({ now }: Field) => now().files.map(({ name, state }) => `${name} ${state._tag}`);

it("has a file that is still on its way go to another message too, whose text takes it along", async () => {
  const page = makeServer().openPage();
  const [from, to] = [page.goTo("copied from"), page.goTo("copied to")];
  const files = put(from, "slow.txt");
  to.act(({ write }) => {
    write(speaksOf(...files));
  });
  expect(states(to)).toEqual(["slow.txt Uploading"]);
  for (const one of sending) {
    one.finish();
  }
  await until(
    "it is with both",
    () => [states(from), states(to)].flat(),
    (all) => all.join() === "slow.txt Done,slow.txt Done",
  );
});

it("says in another message of a file that no page sends any more that it is not there", () => {
  const page = makeServer().openPage();
  const [from, to] = [page.goTo("lost from"), page.goTo("lost to")];
  const files = put(from, "slow.txt");
  from.act(({ discard }) => {
    discard();
  });
  to.act(({ write }) => {
    write(speaksOf(...files));
  });
  expect(states(to)).toEqual(["slow.txt Failed"]);
});

it("has a file that comes back at its place, also where it was still on its way", async () => {
  const field = makeServer().openPage().goTo("order");
  const [first, second] = put(field, "first.txt", "second.txt");
  finish("second.txt");
  await until(
    "the second is there",
    () => states(field),
    (all) => all.includes("second.txt Done"),
  );
  if (first === undefined || second === undefined) {
    throw new Error("Both were added");
  }
  field.act(({ write }) => {
    write(speaksOf(second));
  });
  field.act(({ write }) => {
    write(speaksOf(first, second));
  });
  expect(states(field)).toEqual(["first.txt Uploading", "second.txt Done"]);
  finish("first.txt");
  await until(
    "both are there",
    () => field.now().draft?.files.map(({ name }) => name),
    (all) => all?.join() === "first.txt,second.txt",
  );
});

it("has a file given anew that agents lost with the text that spoke of it", async () => {
  isReleased = true;
  const field = makeServer().openPage().goTo("released");
  const files = put(field, "stays.txt");
  finish("stays.txt");
  await until(
    "it is there",
    () => states(field),
    (all) => all.join() === "stays.txt Done",
  );
  field.act(({ write }) => {
    write(text("See"));
  });
  field.act(({ write }) => {
    write(speaksOf(...files));
  });
  // This page has nothing of it any more to give, so it is not sent as if agents could read it.
  expect(states(field)).toEqual(["stays.txt Failed"]);
});
