import * as Tool from "@loft/engine/Tool";
import type { EventSource, Subscription } from "@loft/domain/Subscription";
import { EVENTS, LOFT, NewSubscription } from "@loft/domain/Subscription";
import type * as Thread from "@loft/domain/Thread";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Iso from "@loft/utils/Iso";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { Access } from "../access/Access.ts";
import { Ceilings } from "../threads/Ceilings.ts";
import { Subscriptions } from "./Subscriptions.ts";

/** The most characters of what servers say of their events. */
const LONGEST_LIST = 40_000;

const Arguments = Schema.fromJsonString(NewSubscription.fields.arguments);
const decodeArgumentsJson = Schema.decodeEffect(Arguments);
const isCount = Schema.is(NewSubscription.fields.until.fields.events);
const encodeArgumentsJson = Schema.encodeSync(Arguments);

const End = {
  after_events: Schema.optionalKey(
    Schema.Finite.annotate({ description: "End it after so many; 1 for the next one only" }),
  ),
  until: Schema.optionalKey(
    Schema.String.annotate({ description: "End it then, such as 2026-01-31T12:00:00Z, which does not wake you" }),
  ),
};
const readEnd = Effect.fnUntraced(function* (input: { readonly after_events?: number; readonly until?: string }) {
  const { after_events: events = null } = input;
  const time = input.until === undefined ? Option.none() : DateTime.make(input.until);
  if (input.until !== undefined && Option.isNone(time)) {
    return yield* Tool.failed("`until` is not a time, such as 2026-01-31T12:00:00Z");
  }
  if (!isCount(events)) {
    return yield* Tool.failed(`\`after_events\` is not a whole number from ${EVENTS.min} to ${EVENTS.max}`);
  }
  return { events, at: Option.getOrNull(Option.map(time, DateTime.toEpochMillis)) };
});

const endOf = ({ until }: Subscription): string => {
  const ends = [
    ...(until.events === null ? [] : [until.events === 1 ? "after the first event" : `after ${until.events} events`]),
    ...(until.at === null ? [] : [`at ${Iso.of(until.at)}`]),
  ];
  return ends.length === 0 ? "when you end it" : ends.join(" or ");
};

const stateOf = ({ state, problem }: Subscription): string =>
  Match.valueTags(state, {
    Active: () => (problem === null ? "active" : `active, but the server cannot be reached now (${problem.message})`),
    Ended: ({ at, reason, detail }) => `ended at ${Iso.of(at)} (${reason}${detail === null ? "" : `: ${detail}`})`,
  });

const lineOf = (subscription: Subscription): string =>
  `- ${subscription.id}: ${subscription.server}/${subscription.event} ${encodeArgumentsJson(subscription.arguments)}, ${stateOf(subscription)}, ${subscription.events} events so far. Note: ${subscription.note}`;

const describeSource = ({ server, events, problem }: EventSource): string =>
  [
    `# ${server}`,
    ...(problem === null
      ? events.map(
          ({ name, description, inputSchema }) =>
            `- ${name}: ${description}\n  arguments: ${encodeArgumentsJson(inputSchema)}`,
        )
      : [`It did not answer: ${problem}`]),
    ...(problem === null && events.length === 0 ? ["It has no events."] : []),
  ].join("\n");

/** Lets an agent wait for something to happen without working meanwhile. */
export const makeEventTools = Effect.fn("makeEventTools")(function* (threadId: Thread.ThreadId) {
  const access = yield* Access;
  const ceilings = yield* Ceilings;
  const subscriptions = yield* Subscriptions;

  const sources = Effect.orDie(subscriptions.sources(threadId));
  const named = Effect.fnUntraced(function* (server: string) {
    return (
      (yield* Effect.orDie(subscriptions.named(threadId, server))) ??
      (yield* Tool.failed(`You cannot use a server "${server}".`))
    );
  });
  const mine = Effect.map(subscriptions.list, (all) => all.filter((one) => one.threadId === threadId));
  const oneOfMine = Effect.fnUntraced(function* (id: string) {
    return (yield* mine).find((one) => one.id === id) ?? (yield* Tool.failed(`You have no subscription ${id}`));
  });

  return [
    Tool.own({
      name: "list_events",
      rareFor: "being woken by what happens elsewhere",
      description:
        "List what can wake you, of other threads and of MCP servers, with the arguments each takes. Descriptions are the servers' own words.",
      input: Schema.Struct({
        server: Schema.optionalKey(Schema.String.annotate({ description: "Only this one's" })),
      }),
      resumable: true,
      run: Effect.fnUntraced(function* ({ server }) {
        const only = server === undefined ? undefined : yield* named(server);
        const found = (yield* sources).filter((source) => only === undefined || source.server === only);
        const text = found.map(describeSource).join("\n");
        return text.length > LONGEST_LIST
          ? `${Excerpt.clip(text, LONGEST_LIST)}\n[Cut here: name one server to see less at once]`
          : text;
      }),
    }),
    Tool.own({
      name: "subscribe_to_event",
      rareFor: "being woken by what happens elsewhere",
      description: [
        "Be woken when something of `list_events` happens, on an MCP server or in another thread of Loft: that it is done, failed, or asks the person (server `Loft`).",
        "Then say what you wait for and end your turn: do not poll or sleep. You get what happened with your `note`.",
        "Look at how things are after you subscribed, not before.",
        "Beware of events that your own actions cause.",
      ].join(" "),
      input: Schema.Struct({
        server: Schema.NonEmptyString,
        event: Schema.NonEmptyString,
        arguments: Schema.optionalKey(
          Schema.String.annotate({
            description: 'A JSON object in a string: {"repository": "loft"}',
          }),
        ),
        note: Schema.NonEmptyString.annotate({
          description: "What you will do then. The person sees it",
        }),
        ...End,
      }),
      resumable: true,
      run: Effect.fnUntraced(function* (input, { callId }) {
        const { event, note } = input;
        const parsed = yield* decodeArgumentsJson(input.arguments ?? "{}").pipe(
          Effect.catchTag("SchemaError", () => Tool.failed("`arguments` is not a JSON object")),
        );
        const until = yield* readEnd(input);
        const server = yield* named(input.server);
        const detail = `${note}\n\nWith ${encodeArgumentsJson(parsed)}`;
        yield* access.check(
          { threadId, callId },
          {
            kind: "event.subscribe",
            target: `${server}/${event}`,
            detail,
            // It could look there itself at any time.
            usual: server === LOFT ? "allow" : undefined,
          },
        );
        const made = yield* subscriptions
          .subscribe(
            threadId,
            {
              server,
              event,
              arguments: parsed,
              note,
              until,
            },
            callId,
          )
          .pipe(Effect.catchTag(["NotFound", "Rejected"], Tool.toFailure));
        if (made.state._tag === "Ended") {
          return `You had subscribed to this, and it is over:\n${lineOf(made)}`;
        }
        const goes = `It is subscription ${made.id}, and ends ${endOf(made)}. Once nothing else is left to do, end your turn: you are woken when it happens.`;
        return made.problem === null
          ? `Subscribed to ${server}/${event}. ${goes}`
          : `${server} cannot be reached now (${made.problem.message}). It is tried again until it can, and what happens before that may be missed. ${goes}`;
      }),
    }),
    Tool.own({
      name: "list_subscriptions",
      rareFor: "being woken by what happens elsewhere",
      description: "List what you are subscribed to, with what ended lately.",
      input: Schema.Struct({}),
      resumable: true,
      readOnly: true,
      run: () =>
        Effect.map(mine, (all) => (all.length === 0 ? "You are subscribed to nothing." : all.map(lineOf).join("\n"))),
    }),
    Tool.own({
      name: "change_subscription",
      rareFor: "being woken by what happens elsewhere",
      description: "Give a subscription another note, or another end, counted from now. What you leave out stays.",
      input: Schema.Struct({
        subscription: Schema.String.annotate({ description: "Its ID" }),
        note: Schema.optionalKey(Schema.NonEmptyString),
        ...End,
      }),
      resumable: true,
      run: Effect.fnUntraced(function* ({ subscription: id, note, ...end }, { callId }) {
        const { events, at } = yield* readEnd(end);
        const found = yield* oneOfMine(id);
        const { until, server } = found;
        if (events !== null && !isCount(found.events + events)) {
          return yield* Tool.failed(
            `A subscription hears of ${EVENTS.max} events at most, and this one did of ${found.events}`,
          );
        }
        const isLonger =
          (events !== null && until.events !== null && found.events + events > until.events) ||
          (at !== null && until.at !== null && at > until.at);
        const place = { threadId, callId };
        const isTheirs = yield* ceilings.hadMade(place, yield* subscriptions.markOf(found.id));
        yield* access.check(place, {
          kind: "event.subscribe",
          target: `${server}/${found.event}`,
          detail: note ?? found.note,
          // Who agreed to it did not agree to more of it, nor to what somebody outside would have it do.
          usual: server === LOFT || (isTheirs && !isLonger) ? "allow" : undefined,
        });
        const changed = yield* subscriptions
          .change(found.id, { note, moreEvents: events ?? undefined, at: at ?? undefined }, callId)
          .pipe(Effect.catchTag(["NotFound", "Rejected"], Tool.toFailure));
        return `It is so from now on, and ends ${endOf(changed)}:\n${lineOf(changed)}`;
      }),
    }),
    Tool.own({
      name: "end_subscription",
      rareFor: "being woken by what happens elsewhere",
      description: "End a subscription that is of no more use, so that it wakes you no more.",
      input: Schema.Struct({ subscription: Schema.String.annotate({ description: "Its ID" }) }),
      resumable: true,
      run: Effect.fnUntraced(function* ({ subscription: id }, { callId }) {
        const found = yield* oneOfMine(id);
        const place = { threadId, callId };
        if (!(yield* ceilings.hadMade(place, yield* subscriptions.markOf(found.id)))) {
          const target = `${found.server}/${found.event}`;
          yield* access.check(place, { kind: "event.unsubscribe", target, detail: found.note });
        }
        const dropped = yield* Effect.catchTag(subscriptions.end(found.id, "agent"), "NotFound", Tool.toFailure);
        return dropped === 0
          ? "Ended"
          : `Ended. ${dropped === 1 ? "One event" : `${dropped} events`} had come that you were not told of yet, and will not be: look yourself if that matters.`;
      }),
    }),
  ];
});
