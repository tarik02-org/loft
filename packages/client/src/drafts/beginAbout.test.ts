import { PluginId } from "@loft/domain/Plugin";
import { toMarkdown } from "@loft/domain/toMarkdown";
import { ZoneId } from "@loft/domain/Zone";
import { onlyIn } from "@loft/domain/Zones";
import { draftAt } from "@loft/plugin/host/viewValues";
import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import { beginAbout } from "#/drafts/beginAbout.ts";
import { MESSAGE, threadDraft } from "#/drafts/threadDrafts.ts";
import { MessageDraft, StartDraft, startOf } from "#/message/drafts.ts";
import { draftStore } from "../testing/draftStore.ts";

const [HOME, WORK] = [ZoneId.make("home"), ZoneId.make("work")];
const lists: Parameters<typeof beginAbout>[2] = {
  presets: [],
  settings: {},
  zones: [HOME, WORK].map((id) => ({ id, name: id, isUsual: id === HOME, settings: {} })),
  environments: [],
  projects: [],
  threads: [],
  older: [],
  requests: [],
  subscriptions: [],
  waits: [],
  outcomes: [],
  equipment: [],
};
const mention = { plugin: PluginId.make("coding"), kind: "issue", id: "ann/acme/app/12", label: "#12 Draw the map" };
const decodeMessage = Schema.decodeUnknownSync(MessageDraft);
const decodeStart = Schema.decodeUnknownSync(Schema.UndefinedOr(StartDraft));
const begun = (zones?: Parameters<typeof beginAbout>[1]["zones"]) => {
  const store = draftStore();
  const id = beginAbout(store, { mention, zones }, lists, HOME);
  const parts = threadDraft(store, id, { at: null, isBeside: false });
  return {
    message: decodeMessage(parts.latest(draftAt(MESSAGE))),
    start: decodeStart(parts.latest(draftAt(startOf(MESSAGE)))),
  };
};

it("begins with what it is about in the message, and nothing chosen where the zone is right", () => {
  const { message, start } = begun(onlyIn(HOME, WORK));
  expect(toMarkdown(message.document ?? {}).trim()).toBe("[@#12 Draw the map](loft:coding/issue/ann/acme/app/12)");
  expect([start, begun().start]).toEqual([undefined, undefined]);
});

it("is in a zone whose threads can read it, where those of the usual one could not", () => {
  expect(begun(onlyIn(WORK)).start?.equipment).toEqual({ parentId: null, environmentIds: [], zoneId: WORK });
});
