import { afterwards, draw, typeInto } from "./draw.ts";
import { PHONE, sizePage, WIDE } from "./page.ts";

import type { ChangesOf } from "@loft/domain/LineComment";
import { makeWanted } from "@loft/plugin/client/wanted";
import { ViewsContext } from "@loft/plugin/host/clientContexts";
import { LinesContext } from "@loft/plugin/host/contexts";
import { useCommenting } from "@loft/plugin/kit/lineComments";
import { useLineNotes } from "@loft/plugin/client/lineComments";
import type { DraftLineComment, LineComments } from "@loft/plugin/client/lineComments";
import type { Saying } from "@loft/plugin/kit/lineComments";
import { useRef } from "react";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";
import { createStore } from "zustand";

import { views } from "./keptViews.ts";

// What becomes of comments on lines: into the message that is written beside them, or kept with the lines.

const PULL: ChangesOf = { _tag: "Mentioned", mention: "[@Fix tides](loft:coding/pull/1)" };
const nothing = () => undefined;

const at = (number: number) => ({
  _tag: "Lines" as const,
  first: { side: "new", number } as const,
  last: { side: "new", number } as const,
  lines: [{ old: null, new: number, text: `line ${number}` }],
  count: 1,
  above: [],
  below: [],
});

function Lines({ saying }: { readonly saying: Saying | undefined }) {
  const { commenting } = useCommenting({
    of: PULL,
    paths: ["tide.ts"],
    loaded: new Map(),
    isShown: false,
    viewer: useRef(null),
    askWhole: () => false,
    mayCome: () => false,
    onReveal: nothing,
    saying,
  });
  return (
    <>
      <output>{commenting.selection?.id}</output>
      {[3, 7].map((number) => (
        <button
          key={number}
          type="button"
          onClick={() => {
            commenting.onChoose("tide.ts", at(number));
          }}
        >
          {`Line ${number}`}
        </button>
      ))}
      <button
        type="button"
        onClick={() => {
          commenting.onChoose("tide.ts", { _tag: "File" });
        }}
      >
        File
      </button>
      {commenting.all.map((one) => (
        <div key={one.key}>{commenting.draw(one, false)}</div>
      ))}
    </>
  );
}

/** With a message that is written beside them, or without one. */
function drawn({ hasMessage, saying }: { readonly hasMessage: boolean; readonly saying?: Saying }) {
  const store = createStore<ReadonlyArray<DraftLineComment>>(() => []);
  const taken: Array<ReadonlyArray<string>> = [];
  const { place } = draw(
    <ViewsContext value={{ place: views(), person: views(), tab: "one", path: [] }}>
      <LinesContext
        value={{
          wanted: makeWanted(),
          comments: {
            store,
            add: (added, { goes }) => {
              if (goes) {
                taken.push(added.map(({ comment }) => comment));
              } else if (hasMessage) {
                store.setState((all) => [...all, ...added], true);
              }
              return hasMessage;
            },
            change: nothing,
            remove: (key) => {
              store.setState((all) => all.filter((one) => one.key !== key), true);
            },
          },
        }}
      >
        <Lines saying={saying} />
      </LinesContext>
    </ViewsContext>,
  );
  const button = (name: string) =>
    [...place.querySelectorAll("button")].find(({ textContent }) => textContent === name);
  const press = (name: string) => {
    flushSync(() => {
      button(name)?.click();
    });
  };
  const fields = () => [...place.querySelectorAll("textarea")];
  return {
    place,
    button,
    press,
    taken,
    /** In which file the lines are that the keys go on from. */
    selected: () => place.querySelector("output")?.textContent ?? "",
    inMessage: () => store.getState().map(({ comment }) => comment),
    written: () => fields().map(({ value }) => value),
    write: (line: string, text: string) => {
      press(line);
      const field = fields().at(-1);
      if (field === undefined) {
        throw new Error("There is no field");
      }
      flushSync(() => {
        field.focus();
        typeInto(field, text);
      });
      // Somebody goes on elsewhere.
      flushSync(() => {
        field.blur();
      });
    },
  };
}

const withComment: Saying = ({ comment }, onDone) => <button type="button" onClick={onDone}>{`Say ${comment}`}</button>;

it("keeps comments on several lines where they are, and gives all of them to the agent at once", () => {
  sizePage(WIDE);
  const lines = drawn({ hasMessage: false });
  lines.write("Line 3", "Which quay?");
  expect(lines.button("To the agent")).toBeDefined();
  lines.write("Line 7", "And when?");
  expect(lines.written()).toEqual(["Which quay?", "And when?"]);
  expect(lines.taken).toEqual([]);
  lines.press("All 2 to the agent");
  expect(lines.taken).toEqual([["Which quay?", "And when?"]]);
  expect(lines.written()).toEqual([]);
});

/** Somebody who writes on while nothing is drawn, as letters of a phone may come several at a time. */
function Hasty({ lineComments }: { readonly lineComments: LineComments }) {
  const notes = useLineNotes({ of: PULL, loaded: new Map(), lineComments, isWithoutSpaces: false, staysHere: false });
  return (
    <>
      <output>{notes.all.map(({ comment }) => comment).join(" | ")}</output>
      <button
        type="button"
        onClick={() => {
          const [one] = notes.all;
          if (one === undefined) {
            notes.open("one", "tide.ts", at(3));
            return;
          }
          for (const text of ["W", "Wh", "Why?"]) {
            notes.change(one, text);
          }
        }}
      >
        Write
      </button>
    </>
  );
}

it.each([true, false])("keeps one comment of letters that come faster than it is drawn, in a message: %s", (has) => {
  const store = createStore<ReadonlyArray<DraftLineComment>>(() => []);
  const lineComments: LineComments = {
    store,
    add: (added) => {
      if (has) {
        store.setState((all) => [...all, ...added], true);
      }
      return has;
    },
    change: (key, change) => {
      store.setState((all) => all.map((one) => (one.key === key ? { ...one, ...change } : one)), true);
    },
    remove: nothing,
  };
  const { place } = draw(
    <ViewsContext value={{ place: views(), person: views(), tab: "one", path: [] }}>
      <Hasty lineComments={lineComments} />
    </ViewsContext>,
  );
  for (let presses = 0; presses < 2; presses += 1) {
    flushSync(() => {
      place.querySelector("button")?.click();
    });
  }
  expect(place.querySelector("output")?.textContent).toBe("Why?");
});

it("keeps a comment on a file with those on lines, by its path alone", () => {
  sizePage(WIDE);
  const lines = drawn({ hasMessage: true, saying: withComment });
  lines.write("File", "Split it");
  lines.write("Line 3", "Which quay?");
  expect(lines.inMessage()).toEqual(["Split it", "Which quay?"]);
  expect(lines.place.querySelector("[aria-label='Comment on tide.ts']")).not.toBeNull();
  lines.press("Say Split it");
  expect(lines.inMessage()).toEqual(["Which quay?"]);
});

it("keeps the focus in the field while a comment is given to the agent", () => {
  sizePage(PHONE);
  const lines = drawn({ hasMessage: false });
  lines.write("Line 3", "Which quay?");
  const pressed = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
  lines.button("To the agent")?.dispatchEvent(pressed);
  // Otherwise the keyboard goes, and the button with it before it is pressed.
  expect(pressed.defaultPrevented).toBe(true);
});

it("lets go of a comment that is said to others, and of that one alone", () => {
  sizePage(PHONE);
  const lines = drawn({ hasMessage: true, saying: withComment });
  lines.write("Line 3", "Which quay?");
  lines.write("Line 7", "And when?");
  // On a phone the message is on another page, and nobody would see what is in it.
  expect(lines.inMessage()).toEqual([]);
  lines.press("Say Which quay?");
  expect(lines.written()).toEqual(["And when?"]);
});

it("puts them into the message that is written beside them, without a word more", () => {
  sizePage(WIDE);
  const lines = drawn({ hasMessage: true });
  lines.write("Line 3", "Which quay?");
  expect(lines.inMessage()).toEqual(["Which quay?"]);
  expect(lines.button("To the agent")).toBeUndefined();
});

it("takes one out of the message that is said to others instead, as a review beside a thread needs", () => {
  sizePage(WIDE);
  const lines = drawn({ hasMessage: true, saying: withComment });
  lines.write("Line 3", "Which quay?");
  lines.write("Line 7", "And when?");
  expect(lines.inMessage()).toEqual(["Which quay?", "And when?"]);
  lines.press("Say Which quay?");
  expect(lines.inMessage()).toEqual(["And when?"]);
});

it("leaves a comment by a button, as Enter begins a line on the keyboard of the screen", () => {
  sizePage(PHONE);
  Object.defineProperty(navigator, "maxTouchPoints", { value: 5, configurable: true });
  afterwards(() => {
    Object.defineProperty(navigator, "maxTouchPoints", { value: 0, configurable: true });
  });
  const lines = drawn({ hasMessage: true });
  lines.press("Line 3");
  const field = lines.place.querySelector("textarea");
  field?.focus();
  const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
  field?.dispatchEvent(enter);
  expect(enter.defaultPrevented).toBe(false);
  expect(lines.selected()).toBe("");
  flushSync(() => {
    lines.place.querySelector<HTMLElement>("[aria-label='Done with the comment on tide.ts, 3']")?.click();
  });
  expect(lines.selected()).toBe("tide.ts");
});
