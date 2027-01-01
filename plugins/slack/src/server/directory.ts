import type { SlackWebApi } from "@effect/chat-slack/SlackWebApi";
import type { Known } from "@loft/domain/Who";
import { PeopleProblem } from "@loft/plugin/server/People";
import * as SearchWords from "@loft/utils/SearchWords";
import type { ChatError } from "effect/chat/ChatError";
import * as Cache from "effect/Cache";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import { refusalOf } from "./checking.ts";
import { decodeEach, personOf } from "./people.ts";
import type { Workplace } from "./people.ts";

/** Slack takes no more at once, and some twenty requests in a minute. */
const PAGE = 999;
const PAGES = 10;
/** For how long nobody is looked for anew. It is in memory alone. */
const KEPT_FOR = Duration.hours(1);
/** As many are offered to choose from. */
const OFFERED = 10;

const decodePage = Schema.decodeUnknownEffect(
  Schema.Struct({
    members: Schema.Array(Schema.Unknown),
    response_metadata: Schema.optionalKey(Schema.Struct({ next_cursor: Schema.optionalKey(Schema.String) })),
  }),
);

/** Why Slack does not say who is there, in words for a person. */
export const problemOf = (error: ChatError): PeopleProblem =>
  new PeopleProblem({
    detail:
      error.reason._tag === "RateLimited"
        ? "Slack was asked too much. Try again in a minute."
        : (refusalOf(error) ?? "Slack did not answer. Try it again in a while."),
  });

const called = ({ name, handle }: Known): string => name ?? handle ?? "";
/** Those whose names begin so, people before bots, and first who is called so from the start. */
export const matching = (all: ReadonlyArray<Known>, words: string): ReadonlyArray<Known> => {
  const rank = (one: Known) =>
    (one.isBot === true ? 2 : 0) +
    ([one.name, one.handle].some((name) => SearchWords.rankOf(name ?? "", words) < 2) ? 0 : 1);
  return all
    .filter(({ handle = "", name = "" }) => SearchWords.areBegunIn([handle, name], words))
    .toSorted((one, other) => rank(one) - rank(other) || called(one).localeCompare(called(other)))
    .slice(0, OFFERED);
};

/**
 * Everybody in a workspace, for whoever looks for somebody. Slack has no search by a name that an app could ask at any
 * time, so all of them are read once somebody searches, and none before that.
 */
export const makeDirectory = Effect.fnUntraced(function* ({
  api,
  ...workplace
}: Workplace & { readonly api: SlackWebApi["Service"] }) {
  const read = Effect.fn("Slack.everybody")(function* () {
    const all: Array<Known> = [];
    let cursor = "";
    for (let page = 0; page < PAGES; page += 1) {
      const answer = yield* Effect.catchTag(
        api.call("users.list", { limit: PAGE, ...(cursor === "" ? {} : { cursor }) }),
        "ChatError",
        problemOf,
      );
      const { members, response_metadata: more } = yield* Effect.catchTag(
        decodePage(answer),
        "SchemaError",
        () => new PeopleProblem({ detail: "Slack answered with something that Loft cannot read" }),
      );
      for (const user of decodeEach(members)) {
        if (user.deleted !== true) {
          all.push(personOf(user, workplace).known);
        }
      }
      cursor = more?.next_cursor ?? "";
      if (cursor === "") {
        return all;
      }
    }
    return yield* new PeopleProblem({
      detail: `More than ${PAGE * PAGES} accounts are in ${workplace.placeName}, too many to look through. Whoever writes to Loft there comes into contacts by themselves.`,
    });
  });
  const everybody = yield* Cache.makeWith(read, {
    capacity: 1,
    timeToLive: Exit.match({ onSuccess: () => KEPT_FOR, onFailure: () => Duration.zero }),
  });
  return (words: string) => Effect.map(Cache.get(everybody, undefined), (all) => matching(all, words));
});
