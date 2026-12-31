import { draw } from "./draw.ts";
import { inApp } from "./inApp.tsx";

import { mentionsIn } from "@loft/domain/Mention";
import { waitUntil } from "@loft/domain/testing/waiting";
import { ZoneId } from "@loft/domain/Zone";
import { Tips } from "@loft/ui/Tip";
import type { TiptapEditorHTMLElement } from "@tiptap/core";
import * as Effect from "effect/Effect";
import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";

import { CommentField } from "../src/components/composer/CommentField.tsx";

// A comment beside the lines of a diff, which is in something that scrolls and cuts off what is over its edge.

const none = () => false;
const nothing = () => undefined;

function drawn(first: string) {
  const said: Array<string> = [];
  let write: (value: string) => void = nothing;
  const Comment = () => {
    const [value, setValue] = useState(first);
    useEffect(() => {
      write = setValue;
    }, []);
    return (
      <CommentField
        ref={null}
        label="Comment on tide.ts, 3"
        value={value}
        zoneId={ZoneId.make("home")}
        onChange={(next) => {
          said.push(next);
          setValue(next);
        }}
        onAbove={none}
        onBelow={none}
        onLeave={nothing}
        onEmptied={nothing}
        onSend={nothing}
        onFiles={() => []}
        onSuggest={() => [{ kind: "skill", id: "forms", label: "forms", hint: "Fills in forms" }]}
      />
    );
  };
  const { place } = draw(
    inApp(
      <Tips>
        <Comment />
      </Tips>,
    ),
  );
  const field = () => place.querySelector<TiptapEditorHTMLElement>("[contenteditable=true]");
  return {
    place,
    said,
    field,
    write: (value: string) => {
      write(value);
    },
  };
}

const option = () => document.querySelector<HTMLElement>("[role=option]");

it("offers nothing where the person is not, though a sign comes into it from the other field of the comment", () => {
  const { field, write } = drawn("Look at");
  flushSync(() => {
    write("Look at @for");
  });
  expect(field()?.textContent).toBe("Look at @for");
  expect(option()).toBeNull();
});

it("offers over all that is on the page what a sign does, and keeps what was chosen as a mention", async () => {
  const { place, said, field } = drawn("Look at");
  expect(field()?.getAttribute("aria-label")).toBe("Comment on tide.ts, 3");
  flushSync(() => {
    field()?.focus();
    field()
      ?.editor?.chain()
      .setTextSelection("Look at".length + 1)
      .insertContent(" $for")
      .run();
  });
  const offered = await Effect.runPromise(
    waitUntil("what is offered", (found: HTMLElement | null) => found !== null)(Effect.sync(option)),
  );
  expect(offered.textContent).toContain("forms");
  expect(place.contains(offered)).toBe(false);
  flushSync(() => {
    offered.click();
  });
  expect(option()).toBeNull();
  expect(mentionsIn(said.at(-1) ?? "")).toEqual([{ kind: "skill", id: "forms", label: "forms" }]);
  expect(field()?.textContent).not.toContain("loft:");
});
