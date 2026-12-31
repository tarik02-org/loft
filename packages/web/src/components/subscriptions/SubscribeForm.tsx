import type { Entered } from "@loft/client/requests/form";
import { filled } from "@loft/client/requests/form";
import { showHidden } from "@loft/domain/hiddenText";
import { EVENTS, LOFT } from "@loft/domain/Subscription";
import type { EventSource } from "@loft/domain/Subscription";
import type * as Thread from "@loft/domain/Thread";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useState } from "react";

import { useEventSources, useSubscribe } from "@loft/client/queries/subscriptions";
import { ModalForm } from "@loft/ui/dialogs";
import { Field, OneOf, text } from "@loft/ui/fields";
import { FormFields } from "#/components/requests/FormFields.tsx";
import { Label } from "@loft/ui/label";
import { Spinner } from "@loft/ui/spinner";
import { Textarea } from "@loft/ui/textarea";
import { OwnEventFields, useWhere } from "#/components/subscriptions/OwnEventFields.tsx";
import { argumentsOf } from "@loft/domain/loftEvents";
import type { Where } from "@loft/domain/loftEvents";
import { argumentFields, argumentsFrom } from "@loft/client/waking/eventArguments";

const decodeArgumentsJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json)),
);
const encodeSchemaJson = Schema.encodeSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json), { space: 2 }),
);

interface SubscribeFormProps {
  readonly threadId: Thread.ThreadId;
  /** Also when it was saved. */
  readonly onDone: () => void;
}

/** Lets a person choose what wakes a thread, from what its servers offer. */
export function SubscribeForm({ threadId, onDone }: SubscribeFormProps) {
  const sources = useEventSources(threadId);
  const subscribe = useSubscribe(threadId);
  const [chosenServer, setServer] = useState<string>();
  const [chosenEvent, setEvent] = useState<string>();
  const [entered, setEntered] = useState<Readonly<Record<string, Entered>>>({});
  const [tried, setTried] = useState(false);

  const offers = sources.data ?? [];
  const source = offers.find(({ server }) => server === chosenServer) ?? (offers.length === 1 ? offers[0] : undefined);
  const isOwn = source?.server === LOFT;
  // Of Loft's own the first one is what most people want.
  const event = source?.events.find(({ name }) => name === chosenEvent) ?? (isOwn ? source.events[0] : undefined);
  const [chosenWhere, setWhere] = useState<Where>();
  const where = useWhere(threadId, chosenWhere);
  const fields = event === undefined ? [] : argumentFields(event.inputSchema);
  const reset = () => {
    setEntered({});
    setTried(false);
  };

  /** What the event is asked for with. It throws what a person reads. */
  const argumentsIn = (form: FormData, { inputSchema }: EventSource["events"][number]) => {
    if (fields === undefined) {
      const written = text(form, "arguments");
      return Option.getOrThrowWith(
        decodeArgumentsJson(written === "" ? "{}" : written),
        () => new Error("The arguments must be a JSON object"),
      );
    }
    const { values, problems } = filled(fields, entered);
    if (problems.size > 0) {
      setTried(true);
      throw new Error("Some arguments are missing or wrong");
    }
    return argumentsFrom(inputSchema, values);
  };

  return (
    <ModalForm
      title="Wake this thread"
      description="When something happens in another thread or on an MCP server, the agent gets the event with your note and continues."
      onCancel={onDone}
      onSaved={onDone}
      onSubmit={(form) => {
        if (source === undefined || event === undefined) {
          throw new Error("Choose an event");
        }
        if (isOwn && where === undefined) {
          throw new Error("Choose a thread or a project");
        }
        const [count, at] = [text(form, "count"), text(form, "at")];
        return subscribe.run({
          server: source.server,
          event: event.name,
          arguments: where !== undefined && isOwn ? argumentsOf(where) : argumentsIn(form, event),
          note: text(form, "note"),
          until: { events: count === "" ? null : Number(count), at: at === "" ? null : new Date(at).getTime() },
        });
      }}
    >
      {sources.isPending && (
        <p className="flex items-center gap-2 text-muted-foreground">
          <Spinner size="sm" />
          Loading events…
        </p>
      )}
      {sources.error !== null && <p className="text-error-foreground">{sources.error.message}</p>}
      {offers.length > 1 && (
        <OneOf
          label="Server"
          options={offers.map(({ server }) => ({ id: server, name: server }))}
          value={source?.server}
          onChange={(chosen) => {
            setServer(chosen);
            setEvent(undefined);
            reset();
          }}
        />
      )}
      {source?.problem !== undefined && source.problem !== null && (
        <p className="text-error-foreground">
          {source.server} didn't list its events: {showHidden(source.problem)}
        </p>
      )}
      {source?.problem === null && source.events.length === 0 && (
        <p className="text-muted-foreground">{source.server} has no events.</p>
      )}
      {isOwn && event !== undefined && (
        <OwnEventFields
          threadId={threadId}
          events={source.events}
          event={event.name}
          onEvent={setEvent}
          where={chosenWhere}
          onWhere={setWhere}
        />
      )}
      {source !== undefined && !isOwn && source.events.length > 0 && (
        <OneOf
          label={offers.length === 1 ? `Event of ${source.server}` : "Event"}
          {...(event === undefined || event.description === "" ? {} : { hint: showHidden(event.description) })}
          options={source.events.map(({ name }) => ({ id: name, name: showHidden(name) }))}
          value={event?.name}
          onChange={(chosen) => {
            setEvent(chosen);
            reset();
          }}
        />
      )}
      {event !== undefined && (
        <>
          {isOwn ? undefined : fields === undefined ? (
            <Label className="grid gap-1.5">
              Arguments, as JSON
              <Textarea
                key={event.name}
                name="arguments"
                rows={3}
                spellCheck={false}
                className="font-mono"
                placeholder="{}"
              />
              <pre className="max-h-40 overflow-auto rounded-lg bg-muted/60 px-3 py-2 font-mono text-xs font-normal text-muted-foreground">
                {showHidden(encodeSchemaJson(event.inputSchema))}
              </pre>
            </Label>
          ) : (
            fields.length > 0 && (
              <FormFields
                fields={fields}
                entered={entered}
                tried={tried}
                onChange={(name, value) => {
                  setEntered((current) => ({ ...current, [name]: value }));
                }}
              />
            )
          )}
          <Label className="grid gap-1.5">
            What to do then
            <Textarea name="note" required rows={2} placeholder="Look at it, and tell me if something is wrong" />
          </Label>
          <div className="grid grid-cols-2 gap-3">
            <Field label="End after events" name="count" type="number" {...EVENTS} placeholder="Never" />
            <Field label="End at" name="at" type="datetime-local" />
          </div>
        </>
      )}
    </ModalForm>
  );
}
