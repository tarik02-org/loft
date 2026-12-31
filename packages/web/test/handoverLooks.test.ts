import { PluginId } from "@loft/domain/Plugin";
import { handoverWebPlugin } from "@loft/plugin-handover/web/plugin";
import type { HandoverLook } from "@loft/plugin/web/Handover";
import { Looks } from "@loft/plugin/web/Looks";
import { createElement } from "react";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vite-plus/test";

import { LookedAmong } from "../src/components/handover/looks.tsx";
import { contributedTo } from "@loft/plugin/host/contributed";
import { awayName, wayOptions } from "@loft/client/models/handoverWays";

const TINY = PluginId.make("tiny");
const words: HandoverLook = {
  id: "words",
  Options: ({ value, isDisabled }) =>
    createElement("input", { disabled: isDisabled, defaultValue: JSON.stringify(value) }),
  Before: ({ engine, details }) => `${engine} gets ${JSON.stringify(details)}`,
};
const contributed = [contributedTo(Looks, TINY, { of: "handover", ...words })];
/** What a component answers with, before that is drawn itself. It has to be asked while something is drawn. */
function answerOf<Props extends object, Answer>(Part: (props: Props) => Answer, props: Props): Answer {
  const answers = new Array<Answer>();
  renderToStaticMarkup(
    createElement(() => {
      answers.push(Part(props));
      return null;
    }),
  );
  const [answer] = answers;
  if (answer === undefined) {
    throw new Error("It was not drawn");
  }
  return answer;
}

const drawn = (way: string | undefined, children: (look: HandoverLook) => ReactNode | undefined) =>
  renderToStaticMarkup(answerOf(LookedAmong, { contributed, way, plain: "plain", children }));
const before = ({ Before }: HandoverLook) =>
  Before && createElement(Before, { engine: "Simple", details: { count: 2 } });

it("draws of a way what its plugin has for it, and else what there is of any", () => {
  expect(drawn("tiny/words", before)).toBe("Simple gets {&quot;count&quot;:2}");
  expect(
    drawn(
      "tiny/words",
      ({ Options }) =>
        Options && createElement(Options, { value: 1, models: [], isDisabled: true, onChange: () => undefined }),
    ),
  ).toBe('<input disabled="" value="1"/>');
  expect(drawn("tiny/words", ({ Part }) => Part && createElement(Part, { text: "", details: undefined }))).toBe(
    "plain",
  );
  // Off, of another plugin, or from before there were several.
  expect(["words", "other/words", "handover/summary", undefined].map((way) => drawn(way, before))).toEqual(
    Array.from({ length: 4 }, () => "plain"),
  );
});

it("has Loft's own ways say what they do in the same way", () => {
  const says = (isWhole: boolean) =>
    drawn("record", ({ Before }) => Before && createElement(Before, { engine: "Simple", details: { isWhole } }));
  expect(says(true)).toContain("gets the whole thread as text");
  expect(says(false)).not.toBe(says(true));
  expect(
    drawn("return", ({ Note }) => Note && createElement(Note, { engine: "S", because: "engine", details: undefined })),
  ).toBe("S picks up where it left off and knows what it missed");
});

const labels = (chosen: string) => wayOptions([{ id: "record", name: "Record" }], chosen).map(([, label]) => label);

it("names a way whose plugin is off", () => {
  const { id, name, description } = handoverWebPlugin;
  const infos = [
    {
      id,
      name,
      description,
      needs: [],
      leaves: null,
      problems: [],
      tools: [],
      actions: [],
      isByPlace: false,
      state: { _tag: "Off" as const },
    },
  ];
  expect(awayName("handover/summary", infos)).toEqual({ name: "Summary", plugin: "Handoff summaries" });
  expect(awayName("gone/words", infos)).toEqual({ name: "Words", plugin: "gone" });
  expect(labels("record")).toEqual(["Automatic", "Record"]);
  expect(labels("handover/summary")).toEqual(["Automatic", "Record", "Summary (off)"]);
});
