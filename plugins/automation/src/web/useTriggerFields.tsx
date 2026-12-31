import type { ProjectId } from "@loft/domain/Project";
import type { NotDone } from "@loft/plugin/client/NotDone";
import { notDone } from "@loft/plugin/client/NotDone";
import { Chips, Field, Labeled, OneOf, text } from "@loft/ui/fields";
import { Select } from "@loft/ui/select";
import { Textarea } from "@loft/ui/textarea";
import { useNow } from "@loft/ui/useNow";
import { fieldTime, zoneHere } from "@loft/utils/wallClock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { useState } from "react";

import type { Automation, Trigger } from "../Automation.ts";
import {
  SENDERS,
  SENDER_IDS,
  UNITS,
  WEEKDAYS,
  cronOf,
  dayTimeOf,
  filterLines,
  filtersFrom,
  inUnits,
  senderOf,
} from "../client/words.ts";
import type { Sender, Weekday } from "../client/words.ts";
import { SourcePart, useSourceForms } from "./SourcePart.tsx";

const WAYS = [
  { id: "day", name: "At a time of day" },
  { id: "once", name: "Once" },
  { id: "every", name: "Every so often" },
  { id: "request", name: "On an HTTP request" },
  { id: "cron", name: "Cron" },
] as const;
/** `comes` is for all sources: which one it is stands beside it. */
type Way = (typeof WAYS)[number]["id"] | "comes";
/** By which a source is known among them. */
const BY_SOURCE = "source:";
const LOOKS_EVERY = 5;

const wayOf = (trigger: Trigger | undefined): Way => {
  switch (trigger?._tag) {
    case undefined:
      return "day";
    case "Once":
      return "once";
    case "Every":
      return "every";
    case "Request":
      return "request";
    case "Comes":
      return "comes";
    case "Cron":
      return dayTimeOf(trigger.expression) === undefined ? "cron" : "day";
  }
};

const HOUR = 3_600_000;
const HERE = zoneHere();
const SENDER_OPTIONS = SENDER_IDS.map((id) => ({ id, name: SENDERS[id].name }));

/** What is chosen of that beside the fields that have names. */
export const ChosenTrigger = Schema.Struct({
  way: Schema.Literals([...WAYS.map(({ id }) => id), "comes"]),
  days: Schema.Array(Schema.Literals(WEEKDAYS.map(({ id }) => id))),
  sender: Schema.optionalKey(Schema.Literals(SENDER_IDS)),
  source: Schema.optionalKey(Schema.String),
  wanted: Schema.optionalKey(Schema.Json),
});

interface TriggerOptions {
  /** Without one, a new automation. */
  readonly automation: Automation | undefined;
  /** What a new one was begun with. */
  readonly before: typeof ChosenTrigger.Type | undefined;
  readonly typed: Readonly<Record<string, string>>;
  /** None for a new one. */
  readonly projectId: ProjectId | null;
}

/** The part of a form that says when an automation runs. */
export function useTriggerFields({ automation, before, typed, projectId }: TriggerOptions) {
  const now = useNow();
  const trigger = automation?.trigger;
  const cron = trigger?._tag === "Cron" ? trigger : undefined;
  const asked = trigger?._tag === "Request" ? trigger : undefined;
  const timeZone = cron?.timeZone ?? HERE;
  const [way, setWay] = useState<Way>(before?.way ?? wayOf(trigger));
  const [days, setDays] = useState<ReadonlyArray<Weekday>>(
    () => before?.days ?? dayTimeOf(cron?.expression ?? "")?.days ?? [],
  );
  const [sender, setSender] = useState<Sender | undefined>(
    asked === undefined ? (before?.sender ?? "github") : senderOf(asked.proof),
  );
  const proof = sender === undefined ? (asked?.proof ?? null) : SENDERS[sender].proof;
  const isKept = automation?.hook?.hasSecret === true && sender === senderOf(asked?.proof ?? null);
  const comes = trigger?._tag === "Comes" ? trigger : undefined;
  const forms = useSourceForms();
  const [source, setSource] = useState(comes?.source ?? before?.source);
  const [wanted, setWanted] = useState(comes?.wanted ?? before?.wanted);
  const every = inUnits(
    trigger?._tag === "Every" || trigger?._tag === "Comes" ? trigger.minutes : way === "comes" ? LOOKS_EVERY : 60,
  );
  const options = [...WAYS, ...forms.map(({ id, name }) => ({ id: `${BY_SOURCE}${id}`, name }))];
  return {
    chosen: {
      way,
      days,
      ...(sender === undefined ? {} : { sender }),
      ...(source === undefined ? {} : { source }),
      ...(wanted === undefined ? {} : { wanted }),
    } satisfies typeof ChosenTrigger.Type,
    triggerFrom: (form: FormData): Effect.Effect<Trigger, NotDone> => {
      switch (way) {
        case "once":
          return Effect.succeed({ _tag: "Once", at: new Date(text(form, "at")).getTime() });
        case "every":
          return Effect.succeed({ _tag: "Every", minutes: Number(text(form, "count")) * Number(text(form, "unit")) });
        case "day":
          return Effect.succeed({ _tag: "Cron", expression: cronOf({ time: text(form, "time"), days }), timeZone });
        case "cron":
          return Effect.succeed({ _tag: "Cron", expression: text(form, "expression"), timeZone });
        case "comes": {
          if (source === undefined || wanted === undefined) {
            return notDone("Say what to look at");
          }
          const minutes = Number(text(form, "count")) * Number(text(form, "unit"));
          return Effect.succeed({ _tag: "Comes", source, wanted, minutes });
        }
        case "request":
          return Effect.map(filtersFrom(text(form, "filters"), asked?.filters), (filters): Trigger => ({
            _tag: "Request",
            proof,
            filters,
          }));
      }
    },
    fields: (
      <>
        <OneOf
          label="When"
          options={options}
          value={way === "comes" ? `${BY_SOURCE}${source}` : way}
          onChange={(next) => {
            const known = WAYS.find(({ id }) => id === next)?.id;
            setWay(known ?? "comes");
            if (known === undefined && next !== `${BY_SOURCE}${source}`) {
              setSource(next.slice(BY_SOURCE.length));
              setWanted(undefined);
            }
          }}
        />
        {way === "comes" && source !== undefined && (
          <SourcePart source={source} projectId={projectId} wanted={wanted} onChange={setWanted} />
        )}
        {way === "once" && (
          <Field
            label="Time"
            name="at"
            type="datetime-local"
            required
            defaultValue={trigger?._tag === "Once" ? fieldTime(trigger.at) : (typed["at"] ?? fieldTime(now + HOUR))}
          />
        )}
        {(way === "every" || way === "comes") && (
          <div key={way} className="grid grid-cols-2 gap-3">
            <Field
              label={way === "every" ? "Every" : "Look every"}
              name="count"
              type="number"
              min={1}
              required
              defaultValue={typed["count"] ?? every.count}
            />
            <Labeled label="Of">
              <Select
                name="unit"
                defaultValue={`${(UNITS.find(({ minutes }) => `${minutes}` === typed["unit"]) ?? every.unit).minutes}`}
                options={UNITS.map(({ minutes, many }) => [`${minutes}`, many] as const)}
              />
            </Labeled>
          </div>
        )}
        {way === "day" && (
          <>
            <Field
              label={timeZone === HERE ? "Time" : `Time in ${timeZone}`}
              name="time"
              type="time"
              required
              defaultValue={dayTimeOf(cron?.expression ?? "")?.time ?? typed["time"] ?? "09:00"}
            />
            <Chips
              label="Days"
              hint="Every day, if you choose none."
              options={WEEKDAYS}
              selected={days}
              onChange={setDays}
            />
          </>
        )}
        {way === "cron" && (
          <Field
            label={`Expression, in the time of ${timeZone}`}
            name="expression"
            required
            className="font-mono"
            defaultValue={cron?.expression ?? typed["expression"]}
            placeholder="0 9 * * 1-5"
          />
        )}
        {way === "request" && (
          <>
            <OneOf
              label="Who sends it"
              hint={
                sender === "anyone"
                  ? "The address is the only secret then."
                  : sender === undefined
                    ? `They prove themselves in ${proof?.header ?? "no header"}.`
                    : `Give ${SENDERS[sender].name} the same secret and the address, which you get after saving.`
              }
              options={SENDER_OPTIONS}
              value={sender}
              onChange={setSender}
            />
            {proof !== null && (
              <Field
                key={sender}
                label="Secret"
                name="secret"
                type="password"
                autoComplete="new-password"
                required={!isKept}
                placeholder={isKept ? "Unchanged" : ""}
              />
            )}
            <Labeled label="Only if">
              <Textarea
                name="filters"
                rows={2}
                spellCheck={false}
                className="font-mono"
                defaultValue={asked === undefined ? typed["filters"] : filterLines(asked.filters).join("\n")}
                placeholder={"headers.x-github-event = pull_request\nbody.action = opened, reopened"}
              />
            </Labeled>
          </>
        )}
      </>
    ),
  };
}
