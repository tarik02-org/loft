import { draw } from "./draw.ts";

import { waitUntil } from "@loft/domain/testing/waiting";
import { Markdown } from "@loft/ui/Markdown";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { flushSync } from "react-dom";
import { createStore, useStore } from "zustand";

const written = createStore(() => "The tides at the north pier come twice a day, and the keeper");
const wraps = { has: () => false, toggle: () => undefined };
const Growing = () => <Markdown text={useStore(written)} streaming wraps={wraps} />;

it.live("leaves the words of a paragraph as they are on the page while more of it is written", () =>
  Effect.gen(function* () {
    const { place } = draw(<Growing />);
    const first = () => document.createTreeWalker(place, NodeFilter.SHOW_TEXT).nextNode();
    const [node, words] = [first(), first()?.nodeValue];
    let changes = 0;
    const observer = new MutationObserver((all) => {
      changes += all.filter(({ target }) => target === node).length;
    });
    observer.observe(place, { characterData: true, subtree: true });
    flushSync(() => {
      written.setState(`${written.getState()} writes them down each morning`, true);
    });
    yield* Effect.sync(() => place.textContent).pipe(
      waitUntil("all that was written", (text) => text.endsWith("each morning")),
    );
    // In a text that is set anew, even to the same, the browser gives up what is selected.
    expect(first()).toBe(node);
    expect(node?.nodeValue).toBe(words);
    expect(changes).toBe(0);
  }),
);
