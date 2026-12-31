import { FORM_WIDTH, Modal, ModalForm, ModalView } from "@loft/ui/dialogs";
import { Field, FieldGroup, OneOf, text } from "@loft/ui/fields";
import { Note } from "@loft/ui/notes";
import { Waiting } from "@loft/ui/Waiting";
import * as Listed from "@loft/utils/Listed";
import type { Reason } from "@loft/utils/Reason";
import * as Effect from "effect/Effect";
import { useState } from "react";

import { NAME } from "../Connection.ts";
import type { ConnectionId, FoundBuckets, S3Connection } from "../Connection.ts";
import {
  useAddBuckets,
  useFoundBuckets,
  useS3Connection,
  useSaveBucket,
  useSaveConnection,
} from "../client/connections.ts";
import { PrefixField, prefixIn } from "./ServiceFields.tsx";

interface ChooseBucketsProps {
  readonly id: ConnectionId;
  readonly onClose: () => void;
}

export const ChooseBucketsDialog = (props: ChooseBucketsProps) => (
  <Modal className={FORM_WIDTH} onClose={props.onClose}>
    <ChooseBuckets {...props} />
  </Modal>
);

/** Which buckets of a connection agents reach: what its key lists is there to be ticked, and else the name is typed. */
export function ChooseBuckets({ id, onClose }: ChooseBucketsProps) {
  const connection = useS3Connection(id);
  const { data: found, error } = useFoundBuckets(id);
  const title = `Buckets of ${connection?.name ?? "the connection"}`;
  if (connection === undefined || found === undefined) {
    return (
      <ModalView title={title} error={error} closing="Close" onClose={onClose}>
        {error === null && <Waiting className="h-40 rounded-lg" />}
      </ModalView>
    );
  }
  const Form = found.whyNot === null ? FoundForm : NamedForm;
  return <Form title={title} connection={connection} found={found} onClose={onClose} />;
}

interface BucketsFormProps {
  readonly title: string;
  readonly connection: S3Connection;
  readonly found: FoundBuckets;
  readonly onClose: () => void;
}

const WHICH = [
  { id: "some", name: "Selected buckets" },
  { id: "all", name: "All buckets" },
] as const;

function FoundForm({ title, connection, found, onClose }: BucketsFormProps) {
  const save = useSaveConnection();
  const add = useAddBuckets();
  const [hasAll, setHasAll] = useState(connection.hasAll);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [except, setExcept] = useState<ReadonlySet<string>>(new Set(connection.except));
  const added = new Set(connection.buckets.filter(({ prefix }) => prefix === "").map(({ bucket }) => bucket));
  /** These are reached by their own rows alone, whatever is said of all. */
  const apart = new Set(connection.buckets.map(({ bucket }) => bucket));
  const { buckets: _buckets, ...said } = connection;
  const openAll = (all: boolean): Effect.Effect<unknown, Reason> =>
    all || connection.hasAll ? save.run({ ...said, hasAll: all, except: all ? [...except] : [] }) : Effect.void;
  return (
    <ModalForm
      title={title}
      onCancel={onClose}
      onSaved={onClose}
      onSubmit={() =>
        hasAll
          ? openAll(true)
          : // What is to be closed first: it stays closed if the rest fails.
            Effect.andThen(openAll(false), add.run({ id: connection.id, buckets: [...ticked] }))
      }
    >
      <OneOf
        label="Agents can use"
        options={WHICH}
        value={hasAll ? "all" : "some"}
        onChange={(which) => {
          setHasAll(which === "all");
        }}
      />
      {hasAll && (
        <Note tone="warning">Buckets that are made later are open to agents too, without another question.</Note>
      )}
      {hasAll ? (
        <Ticks
          label="Except"
          // One that is gone may come again.
          names={[...new Set([...found.names, ...connection.except])].toSorted()}
          ticked={except}
          noteOf={(name) => (apart.has(name) ? "Has its own row" : undefined)}
          isFixed={(name) => apart.has(name)}
          onChange={setExcept}
        />
      ) : (
        <Ticks
          label="Buckets"
          names={found.names}
          ticked={new Set([...ticked, ...added])}
          noteOf={(name) => (added.has(name) ? "Added" : undefined)}
          isFixed={(name) => added.has(name)}
          onChange={(next) => {
            setTicked(new Set([...next].filter((name) => !added.has(name))));
          }}
        />
      )}
      {found.own.length > 0 && (
        <Note tone="quiet">Loft keeps its own files in {Listed.and(found.own)}, so agents can't use it.</Note>
      )}
    </ModalForm>
  );
}

interface TicksProps {
  readonly label: string;
  readonly names: ReadonlyArray<string>;
  readonly ticked: ReadonlySet<string>;
  readonly noteOf: (name: string) => string | undefined;
  readonly isFixed?: (name: string) => boolean;
  readonly onChange: (ticked: ReadonlySet<string>) => void;
}

const Ticks = ({ label, names, ticked, noteOf, isFixed, onChange }: TicksProps) => (
  <FieldGroup label={label}>
    {names.length === 0 ? (
      <p className="text-sm text-muted-foreground">There are no buckets yet.</p>
    ) : (
      <div className="max-h-72 divide-y divide-border/50 overflow-y-auto rounded-lg border">
        {names.map((name) => (
          <label
            key={name}
            className="flex min-h-9 cursor-pointer items-center gap-2.5 px-3 py-1.5 has-disabled:cursor-default has-disabled:opacity-64 max-sm:min-h-11"
          >
            <input
              type="checkbox"
              className="size-3.5 shrink-0 cursor-pointer accent-primary disabled:cursor-default max-sm:size-5"
              disabled={isFixed?.(name) ?? false}
              checked={ticked.has(name)}
              onChange={({ currentTarget }) => {
                onChange(
                  new Set(currentTarget.checked ? [...ticked, name] : [...ticked].filter((one) => one !== name)),
                );
              }}
            />
            <span className="min-w-0 flex-1 truncate">{name}</span>
            <span className="shrink-0 text-xs text-muted-foreground">{noteOf(name)}</span>
          </label>
        ))}
      </div>
    )}
  </FieldGroup>
);

/** For a key that lists nothing: all buckets cannot be had with it, so that is not offered. */
function NamedForm({ title, connection, found, onClose }: BucketsFormProps) {
  const save = useSaveBucket();
  const [newId] = useState(() => crypto.randomUUID());
  return (
    <ModalForm
      title={title}
      action="Add"
      onCancel={onClose}
      onSaved={onClose}
      onSubmit={(form) => {
        const bucket = text(form, "bucket");
        return save.run({
          newId,
          id: null,
          connectionId: connection.id,
          name: bucket,
          bucket,
          prefix: prefixIn(form),
          credential: null,
          about: "",
        });
      }}
    >
      <Note tone="quiet">
        {found.whyNot}, so Loft can't list the buckets. Enter the name of one. To open all buckets, use a key that may
        list them.
      </Note>
      <Field label="Bucket" name="bucket" required {...NAME} />
      <PrefixField hint="Agents only reach what is in it." />
    </ModalForm>
  );
}
