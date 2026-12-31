import { useFork } from "@loft/plugin/client/effects";
import { GoTo, useGoTo } from "@loft/plugin/client/GoTo";
import { useStart } from "@loft/plugin/client/start";
import { StoppedContext } from "@loft/plugin/host/runtime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { useState } from "react";
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { Services } from "@loft/plugin/host/services";
import * as Context from "effect/Context";
import { expect, it } from "@effect/vitest";

import { draw, finishDrawing } from "./draw.ts";
import { NOWHERE } from "./inApp.tsx";

/** A component that a test gives something else. */
function changing<Given>(first: Given, Part: (props: { readonly given: Given }) => ReactNode) {
  const holder: { give?: (next: Given) => void } = {};
  function Holder() {
    const [given, setGiven] = useState<{ readonly now: Given }>({ now: first });
    holder.give = (now) => {
      setGiven({ now });
    };
    return <Part given={given.now} />;
  }
  const { leave } = draw(<Holder />);
  finishDrawing();
  return {
    leave: () => {
      leave();
      finishDrawing();
    },
    give: (next: Given) => {
      flushSync(() => {
        holder.give?.(next);
      });
      finishDrawing();
    },
  };
}

it("has what a component holds there until it goes, or is of another thing", () => {
  const said: Array<string> = [];
  const { give, leave } = changing("tides", ({ given }) => {
    useFork(
      () =>
        given === "nothing"
          ? undefined
          : Effect.acquireRelease(
              Effect.sync(() => {
                said.push(`holds ${given}`);
              }),
              () =>
                Effect.sync(() => {
                  said.push(`lets go of ${given}`);
                }),
            ),
      [given],
    );
    return null;
  });
  expect(said).toEqual(["holds tides"]);
  give("harbour");
  expect(said.slice(1)).toEqual(["lets go of tides", "holds harbour"]);
  give("nothing");
  expect(said.slice(3)).toEqual(["lets go of harbour"]);
  give("tides");
  leave();
  expect(said.slice(4)).toEqual(["holds tides", "lets go of tides"]);
});

it.live("begins within the press, goes on when the component has gone, and ends with its plugin", () =>
  Effect.gen(function* () {
    const said: Array<string> = [];
    const [stopped, ended] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()];
    const page: { press?: () => void } = {};
    function Pressed() {
      const start = useStart();
      page.press = () => {
        start(
          Effect.andThen(
            Effect.sync(() => {
              said.push("begun");
            }),
            Effect.never,
          ).pipe(Effect.onInterrupt(() => Deferred.succeed(ended, undefined))),
        );
        said.push("pressed");
      };
      return null;
    }
    const { leave } = draw(
      <StoppedContext value={Deferred.await(stopped)}>
        <Pressed />
      </StoppedContext>,
    );
    page.press?.();
    expect(said).toEqual(["begun", "pressed"]);
    leave();
    finishDrawing();
    expect(Deferred.isDoneUnsafe(ended)).toBe(false);
    yield* Deferred.succeed(stopped, undefined);
    yield* Deferred.await(ended);
  }),
);

it("gives an effect the same as the component has around it, and stays the same function meanwhile", () => {
  const went: Array<string> = [];
  const goTo = (name: string) =>
    Context.make(GoTo, {
      ...NOWHERE.goTo,
      settings: () =>
        Effect.sync(() => {
          went.push(name);
        }),
    });
  const [outer, inner] = [goTo("outer"), goTo("inner")];
  const starts = new Set<unknown>();
  const page: { press?: () => void } = {};
  const { give } = changing(1, () => (
    <Services add={outer}>
      <Services add={inner}>
        <Asks />
      </Services>
    </Services>
  ));
  function Asks() {
    const start = useStart();
    const { settings } = useGoTo();
    starts.add(start);
    page.press = () => {
      start(settings("keychain"));
      start(Effect.flatMap(GoTo, (there) => there.settings("keychain")));
    };
    return null;
  }
  page.press?.();
  expect(went).toEqual(["inner", "inner"]);
  give(2);
  give(3);
  expect(starts.size).toBe(1);
});
