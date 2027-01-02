import { parseMentionLink } from "@loft/domain/Mention";
import { Effort } from "@loft/domain/Model";
import { answererOf, placeWanted } from "@loft/domain/Request";
import type { Answer, ChangeAsk, ChangePlace, SettingWanted } from "@loft/domain/Request";
import { layersOf, resolve, sourceName } from "@loft/domain/Settings";
import { changedBy } from "@loft/domain/SettingsChange";
import { parseSettingsId } from "@loft/domain/settingsLinks";
import { knownSetting } from "@loft/domain/settingValues";
import type { WantedValue } from "@loft/domain/settingValues";
import type { Thread } from "@loft/domain/Thread";
import * as Tool from "@loft/engine/Tool";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

import { Requests } from "../access/Requests.ts";
import { makeSettingsAt, placeIn, withOwn } from "../starting/settingsAt.ts";
import { makeStarting } from "../starting/starting.ts";
import { FOR_SETTINGS } from "./findSettings.ts";
import { makeSettingsToRead } from "./settingsToRead.ts";
import type { PlaceInReach } from "./settingsToRead.ts";

const PLACES = { project: "Project", zone: "Zone", everywhere: "Everywhere" } as const;

const Input = Schema.Struct({
  setting: Schema.NonEmptyString.annotate({ description: "Its link, as `find_settings` has it" }),
  value: Schema.optionalKey(
    Schema.Union([Schema.Boolean, Schema.Finite, Schema.String]).annotate({
      description: "As `find_settings` says what it takes",
    }),
  ),
  effort: Schema.optionalKey(Effort),
  profile: Schema.optionalKey(Schema.NonEmptyString),
  place: Schema.Literals(["project", "zone", "everywhere"]).annotate({
    description:
      "Where it is to count: for this project, for its zone or everywhere. The person can choose another one",
  }),
  why: Schema.NonEmptyString.annotate({
    description: "Why you propose it, in a sentence or two: the person decides by it",
  }),
});

/** What the agent hears, and which words of it are the person's. */
const outputOf = ({ of, places }: ChangeAsk, answer: Answer): Tool.ToolOutput => {
  switch (answer._tag) {
    case "Changed": {
      const name = placeWanted({ places }, answer.at)?.name ?? "";
      return { text: `${answererOf(answer)} agreed. “${of.title}” is now ${of.value} in ${name}.`, byPerson: [] };
    }
    case "Outdated":
      return {
        text: "The person agreed, but the setting had been changed since you proposed it, so nothing was written. Look at it again with `find_settings`, and propose it anew only if it still makes sense.",
      };
    case "Declined":
      return answer.note === undefined
        ? {
            text: `${answererOf(answer)} does not want this change. Nothing was changed. Do not propose it again.`,
            byPerson: [],
          }
        : {
            text: `${answererOf(answer)} does not want this change, and says what to do instead:\n\n${answer.note}`,
            byPerson: [answer.note],
          };
    // The others are answers to other kinds of requests.
    case "Approved":
    case "Filled":
    case "Visited":
    case "Given":
    case "Said":
    case "YouDecide":
      return { text: "Nothing was changed." };
  }
};

/** Lets an agent show the person a card with a change to a setting. Only they make it. */
export const makeProposeSetting = Effect.fn("makeProposeSetting")(function* ({
  id: threadId,
  projectId,
}: Pick<Thread, "id" | "projectId">) {
  const requests = yield* Requests;
  const starting = yield* makeStarting;
  const settingsAt = yield* makeSettingsAt();
  const toRead = yield* makeSettingsToRead(projectId);

  const wantedOf = Effect.fnUntraced(function* ({
    value,
    effort,
    profile,
  }: typeof Input.Type): Effect.fn.Return<WantedValue, Tool.ToolFailure> {
    if (typeof value === "boolean" || typeof value === "number") {
      return value;
    }
    if (value === undefined && profile === undefined) {
      return yield* Tool.failed("Say a `value`.");
    }
    const layers = yield* Effect.orDie(settingsAt.layers({ _tag: "Project", projectId }));
    const { work } = yield* starting.pick(
      {
        ...(value === undefined ? {} : { model: value }),
        ...(effort === undefined ? {} : { effort }),
        ...(profile === undefined ? {} : { profile }),
      },
      {
        settings: resolve(layers),
        levels: Effect.succeed([]),
        usual: Tool.failed("Say a `value`."),
      },
    );
    return work.model === undefined
      ? yield* Tool.failed("Say a `value`.")
      : { model: work.model, ...(work.effort === undefined ? {} : { effort: work.effort }) };
  });

  /** One where the change would say something new that counts there, or why there is none. */
  const offer = Effect.fnUntraced(function* (place: PlaceInReach, setting: SettingWanted) {
    const layers = yield* settingsAt.layers(place.at);
    const named = yield* settingsAt.named;
    const now = placeIn(place, setting, layers, named);
    if (now.value === setting.value || Equal.equals(now.before, setting.change)) {
      return `It is ${setting.value} in ${place.name} already.`;
    }
    const then = placeIn(place, setting, withOwn(layers, place.at, setting.change), named);
    return then.value === setting.value && (then.source === null || then.source.enforced !== true)
      ? now
      : `${then.source === null ? "Something else" : sourceName(then.source)} decides it in ${place.name}, so nothing would change there. Only the person can change that.`;
  });

  const proposed = Effect.fnUntraced(function* (input: typeof Input.Type, call: Pick<Tool.ToolCall, "callId">) {
    const link = parseMentionLink(input.setting);
    const target = link?.plugin === undefined && link?.kind === "settings" ? parseSettingsId(link.id) : undefined;
    const known = target === undefined ? undefined : knownSetting(target.page, target.row);
    if (known?.proposable === undefined) {
      return yield* Tool.failed(
        target === undefined
          ? "This is no link to a setting. `find_settings` has them."
          : "You can't propose a change to this. Give the person its link, and say what you would change.",
      );
    }
    const { page, part, proposable } = known;
    const change = proposable.change(yield* wantedOf(input));
    if (change === undefined) {
      return yield* Tool.failed(`“${part.title}” takes ${proposable.takes}.`);
    }

    const near = yield* toRead.places({ threadId, callId: call.callId });
    const first = near.find(({ at }) => at._tag === PLACES[input.place]);
    if (first === undefined) {
      return yield* Tool.failed("You can't reach the settings of that place from here.");
    }
    const named = yield* settingsAt.named;
    const value = known.value(resolve(layersOf(changedBy({}, change), undefined, [])), named).words;
    const of: SettingWanted = {
      _tag: "Setting",
      page,
      row: part.id,
      title: part.title,
      ...(part.description === undefined ? {} : { description: part.description }),
      change,
      value,
    };
    const offered = yield* offer(first, of);
    if (typeof offered === "string") {
      return yield* Tool.failed(offered);
    }
    const others = yield* Effect.forEach(
      near.filter((one) => one !== first),
      (one) => offer(one, of),
    );
    const places = Arr.make(offered, ...others.filter((one): one is ChangePlace => typeof one !== "string"));
    return { _tag: "Change", of, why: input.why, places } satisfies ChangeAsk;
  });

  return Tool.own({
    name: "propose_setting",
    rareFor: FOR_SETTINGS,
    description:
      "Propose a change to a setting of Loft. The person sees a card with what it is now and what it would be, and only they make the change: you are told what came of it, which may take long. Propose what they asked for, or what clearly helps them, one setting at a time, and never the same again once they declined. `find_settings` says which can be proposed. For all others give them the link.",
    input: Input,
    // It finds its card by the call, and the card stays as it was.
    resumable: true,
    leavable: true,
    run: Effect.fnUntraced(
      function* (input, { callId }) {
        const shown = (yield* requests.ofThread(threadId)).find((one) => one.callId === callId)?.ask;
        const ask = shown?._tag === "Change" ? shown : yield* proposed(input, { callId });
        return outputOf(ask, yield* requests.ask({ threadId, callId, key: "change", ask }));
      },
      Effect.catchTag("NotFound", Tool.toFailure),
    ),
  });
});
