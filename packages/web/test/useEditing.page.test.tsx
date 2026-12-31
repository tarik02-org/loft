import { draw } from "./draw.ts";

import { queryClient } from "@loft/client/connection/client";
import { runIn } from "@loft/client/connection/place";
import { useEditing } from "@loft/client/files/useEditing";
import { FileMovedOn, markOfText } from "@loft/domain/FilePlace";
import type { FileAddress } from "@loft/domain/FilePlace";
import { ProjectId } from "@loft/domain/Project";
import { RepositoryId } from "@loft/domain/Repository";
import { waitUntil } from "@loft/domain/testing/waiting";
import { ViewsContext } from "@loft/plugin/host/clientContexts";
import { QueryClientProvider } from "@tanstack/react-query";
import * as Effect from "effect/Effect";
import { flushSync } from "react-dom";
import { beforeAll, expect, it } from "vite-plus/test";
import { createStore, useStore } from "zustand";

import { makePage } from "../src/connection/page.ts";
import { views } from "./keptViews.ts";
import { Refused, standIn } from "./standInServer.ts";

const PROJECT = ProjectId.make("p-1");

/** The files as they are where they are, by their paths. None is `null` there. */
const files = new Map<string, string | null>();

beforeAll(() => {
  standIn({
    "files.save": ({ path, before, text }) => {
      const there = files.get(path) ?? null;
      if ((there === null ? null : markOfText(there)) !== before) {
        throw new Refused(new FileMovedOn());
      }
      files.set(path, text);
      return undefined;
    },
    "files.stat": ({ path }) =>
      typeof files.get(path) === "string" ? { name: path, kind: "file", size: 1, modifiedAt: 1 } : null,
  });
  runIn(makePage());
});

/** Opens a file with this in it. The page sees what others make of it with `look`. */
function opened(path: string, text: string, place = views()) {
  files.set(path, text);
  const address: FileAddress = { place: { _tag: "Repository", repositoryId: RepositoryId.make("r-1") }, path };
  const seen = createStore<{ readonly text: string | null }>(() => ({ text }));
  let last: ReturnType<typeof useEditing> | undefined;
  const Editing = () => {
    last = useEditing(PROJECT, address, useStore(seen).text);
    return null;
  };
  const { leave } = draw(
    <QueryClientProvider client={queryClient}>
      <ViewsContext value={{ place, person: views(), tab: "one", path: [] }}>
        <Editing />
      </ViewsContext>
    </QueryClientProvider>,
  );
  const now = () => {
    if (last === undefined) {
      throw new Error("Nothing is drawn");
    }
    return last;
  };
  return {
    now,
    leave,
    look: () => {
      flushSync(() => {
        seen.setState({ text: files.get(path) ?? null });
      });
    },
    does: (what: (editing: ReturnType<typeof now>) => void) => {
      flushSync(() => {
        what(now());
      });
    },
    until: (what: string, isSo: (editing: ReturnType<typeof now>) => boolean) =>
      waitUntil(what, isSo)(Effect.sync(now)),
  };
}

it("saves what was typed, and goes on with what is typed meanwhile", () =>
  Effect.gen(function* () {
    const { now, does, look, until } = opened("on.txt", "one");
    does(({ change }) => {
      change("one two");
    });
    does(({ save }) => {
      save();
    });
    does(({ change }) => {
      change("one two three");
    });
    yield* until("the end of saving", ({ isSaving }) => !isSaving);
    look();
    expect(files.get("on.txt")).toBe("one two");
    expect(now()).toMatchObject({ text: "one two three", isChanged: true, isBehind: false });
    does(({ save }) => {
      save();
    });
    yield* until("the end of saving", ({ isSaving }) => !isSaving);
    look();
    expect(files.get("on.txt")).toBe("one two three");
    expect(now()).toMatchObject({ text: "one two three", isChanged: false, error: null });
  }).pipe(Effect.runPromise));

it("keeps what was typed without a pause when its tab is gone, and has it again", () => {
  const place = views();
  const first = opened("kept.txt", "one", place);
  first.does(({ change }) => {
    change("one two");
  });
  first.leave();
  expect(opened("kept.txt", "one", place).now()).toMatchObject({ text: "one two", isChanged: true });
});

it("has nothing to save once it is again what it was", () => {
  const { now, does } = opened("back.txt", "one");
  does(({ change }) => {
    change("one two");
  });
  does(({ change }) => {
    change("one");
  });
  expect(now().isChanged).toBe(false);
});

it("shows what others have made of a file that nobody has changed here", () => {
  const { now, look } = opened("others.txt", "one");
  files.set("others.txt", "theirs");
  look();
  expect(now()).toMatchObject({ text: "theirs", isChanged: false, isBehind: false });
});

it("writes over what others have made only once the person has seen it", () =>
  Effect.gen(function* () {
    const { now, does, look, until } = opened("both.txt", "one");
    does(({ change }) => {
      change("mine");
    });
    files.set("both.txt", "theirs");
    does(({ save }) => {
      save();
    });
    yield* until("the refusal", ({ error }) => error !== null);
    expect(files.get("both.txt")).toBe("theirs");
    look();
    expect(now()).toMatchObject({ text: "mine", there: "theirs", isBehind: true, isComparing: true });
    does(({ saveOver }) => {
      saveOver();
    });
    yield* until("the end of saving", ({ isSaving }) => !isSaving);
    look();
    expect(files.get("both.txt")).toBe("mine");
    expect(now()).toMatchObject({ isChanged: false, isComparing: false });
  }).pipe(Effect.runPromise));

it("lets one take what others have made in place of one's own", () => {
  const { now, does, look } = opened("take.txt", "one");
  does(({ change }) => {
    change("mine");
  });
  files.set("take.txt", "theirs");
  look();
  does(({ discard }) => {
    discard();
  });
  expect(now()).toMatchObject({ text: "theirs", isChanged: false });
  expect(files.get("take.txt")).toBe("theirs");
});

it("writes a file anew that is gone", () =>
  Effect.gen(function* () {
    const { now, does, look, until } = opened("gone.txt", "one");
    does(({ change }) => {
      change("mine");
    });
    files.set("gone.txt", null);
    look();
    expect(now()).toMatchObject({ text: "mine", there: null, isChanged: true, isBehind: false });
    does(({ save }) => {
      save();
    });
    yield* until("the end of saving", ({ isSaving }) => !isSaving);
    expect(files.get("gone.txt")).toBe("mine");
  }).pipe(Effect.runPromise));
