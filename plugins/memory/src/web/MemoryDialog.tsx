import type { Fragment, Reference } from "@loft/domain/Reference";
import { parentsAmong } from "@loft/domain/projectTree";
import { notDone } from "@loft/plugin/client/NotDone";
import { useEnvironments, useOlder, useProjects, useThread, useThreads, useZones } from "@loft/plugin/client/known";
import { ViewScope, useViewSet } from "@loft/plugin/client/view";
import { Quotation, shortened } from "@loft/plugin/kit/Quotation";
import { Fold } from "@loft/ui/Fold";
import { Markdown } from "@loft/ui/Markdown";
import { Button } from "@loft/ui/button";
import { Modal, ModalForm, ModalView } from "@loft/ui/dialogs";
import { Field, Labeled, OneOf, text } from "@loft/ui/fields";
import { Timestamp } from "@loft/ui/parts";
import { Select } from "@loft/ui/select";
import { Textarea } from "@loft/ui/textarea";
import * as Slug from "@loft/utils/Slug";
import { useState } from "react";

import { LONGEST_BODY, LONGEST_DESCRIPTION, LONGEST_NAME, LONGEST_ORIGIN, scopeKey } from "../Memory.ts";
import type { Memory, MemoryId, MemoryScope, MemoryType } from "../Memory.ts";
import { useApplyMemories, useKnownRepositories, useMemory } from "../client/memory.ts";
import { rememberedAs } from "./rememberedAs.ts";
import { TYPES, TYPE_OPTIONS, allPlaces, placeName, placeOptions } from "./places.ts";

/** What a person selected in a thread, and where that would apply. */
interface Beginning {
  readonly reference: Reference;
  readonly scope: MemoryScope;
}

export interface MemoryDialogProps {
  /** Without one, a new memory. */
  readonly memoryId?: MemoryId | undefined;
  /** What a new one begins with. */
  readonly from?: Beginning | undefined;
  /** Where a new one applies at first, when it is from nothing that was selected. */
  readonly scope?: MemoryScope | undefined;
  readonly onClose: () => void;
}

/** Shows a memory, to be changed when the person wants to; or makes a new one. */
export function MemoryDialog({ memoryId, from, scope, onClose }: MemoryDialogProps) {
  // As it was when they began, so that what somebody else changes meanwhile is not written over.
  const [editing, setEditing] = useState<Memory>();
  return (
    <Modal className="sm:max-w-2xl" onClose={onClose}>
      {memoryId === undefined ? (
        <MemoryForm from={from} scope={scope} onSaved={onClose} onCancel={onClose} />
      ) : editing === undefined ? (
        <Reading memoryId={memoryId} onEdit={setEditing} onClose={onClose} />
      ) : (
        <MemoryForm
          memory={editing}
          onSaved={() => {
            setEditing(undefined);
          }}
          onCancel={() => {
            setEditing(undefined);
          }}
        />
      )}
    </Modal>
  );
}

interface ReadingProps {
  readonly memoryId: MemoryId;
  readonly onEdit: (memory: Memory) => void;
  readonly onClose: () => void;
}

function Reading({ memoryId, onEdit, onClose }: ReadingProps) {
  const lists = { zones: useZones(), projects: useProjects(), environments: useEnvironments(), threads: useThreads() };
  const { data: memory, error } = useMemory(memoryId);
  const by = useThread(memory?.threadId).thread;
  return (
    <ModalView
      title={memory?.name ?? "Memory"}
      description={memory?.description ?? ""}
      error={error}
      closing="Done"
      actions={
        <Button
          disabled={memory === undefined}
          onClick={() => {
            if (memory !== undefined) {
              onEdit(memory);
            }
          }}
        >
          Change
        </Button>
      }
      onClose={onClose}
    >
      {memory !== undefined && (
        <>
          <p className="flex flex-wrap gap-x-1.5 text-xs text-muted-foreground">
            <span>{placeName(memory.scope, lists)}</span>
            <span aria-hidden>·</span>
            <span>{TYPES[memory.type]}</span>
            <span aria-hidden>·</span>
            <span>
              {memory.isByAgent ? (by === undefined ? "By an agent" : `By the agent of “${by.title}”`) : "By you"}
            </span>
            <Timestamp at={memory.changedAt} />
          </p>
          <ViewScope name="memory">
            <Body text={memory.body} />
          </ViewScope>
          {memory.origins.length > 0 && (
            <section aria-label="Why" className="grid gap-1.5">
              <h3 className="text-xs text-muted-foreground">Why it was kept</h3>
              {memory.origins.map((origin) => (
                <Quotation key={JSON.stringify(origin)} quoted={origin} onLeave={onClose} />
              ))}
            </section>
          )}
        </>
      )}
    </ModalView>
  );
}

const Body = ({ text: markdown }: { readonly text: string }) => (
  <Markdown text={markdown} wraps={useViewSet("wrapped")} />
);

const placeOf = ({ threadId, position, path, start, end }: Reference): Fragment => ({
  threadId,
  position,
  path,
  start,
  end,
});

/** What the form has at first: what there is, or what was selected. */
function beginningOf(memory: Memory | undefined, from: Beginning | undefined) {
  if (memory !== undefined || from === undefined) {
    return memory;
  }
  const { words, who } = from.reference;
  return { ...rememberedAs(words, who), scope: from.scope };
}

interface MemoryFormProps {
  readonly memory?: Memory;
  readonly from?: Beginning | undefined;
  readonly scope?: MemoryScope | undefined;
  readonly onSaved: () => void;
  readonly onCancel: () => void;
}

function MemoryForm({ memory, from, scope: usual, onSaved, onCancel }: MemoryFormProps) {
  const projects = useProjects();
  const lists = {
    zones: useZones(),
    projects,
    environments: useEnvironments(),
    parents: parentsAmong(projects, useThreads(), useOlder()),
  };
  const repositories = useKnownRepositories();
  const apply = useApplyMemories();
  const first = beginningOf(memory, from);
  const [type, setType] = useState<MemoryType>(first?.type ?? (usual === undefined ? "user" : "project"));
  const [dropped, setDropped] = useState<ReadonlyArray<number>>([]);
  const applies = first?.scope ?? usual ?? { _tag: "Global" as const };
  const places = [applies, ...allPlaces(lists, repositories)];
  return (
    <ModalForm
      title={memory === undefined ? "New memory" : `Edit ${memory.name}`}
      description="One fact agents should know in later threads."
      onSaved={onSaved}
      onCancel={onCancel}
      onSubmit={(form) => {
        const scope = places.find((one) => scopeKey(one) === text(form, "place"));
        if (scope === undefined) {
          return notDone("Choose where it applies");
        }
        const why = text(form, "origin").trim();
        const quoted = from?.reference;
        const origin =
          quoted === undefined
            ? { text: why }
            : { text: why === "" ? shortened(quoted.words, LONGEST_ORIGIN) : why, from: placeOf(quoted) };
        const said = {
          // Also where the field was not left, which makes it one: Enter sends the form.
          name: Slug.of(text(form, "name")),
          description: text(form, "description"),
          type,
          body: text(form, "body"),
          scope,
          ...(origin.text === "" ? {} : { origin }),
        };
        return apply.run(
          memory === undefined
            ? { message: `Add ${said.name}`, changes: [{ _tag: "Create", ...said }] }
            : {
                message: `Change ${said.name}`,
                changes: [{ _tag: "Update", id: memory.id, version: memory.version, dropped, ...said }],
              },
        );
      }}
    >
      <Field
        label="Name"
        name="name"
        required
        maxLength={LONGEST_NAME}
        defaultValue={first?.name}
        placeholder="test-database"
        onBlur={({ currentTarget }) => {
          currentTarget.value = Slug.of(currentTarget.value);
        }}
      />
      <Field
        label="Description"
        name="description"
        required
        maxLength={LONGEST_DESCRIPTION}
        defaultValue={first?.description}
        placeholder="Agents use this line to decide whether to read it"
      />
      <Labeled label="Text">
        <Textarea
          name="body"
          required
          rows={7}
          maxLength={LONGEST_BODY}
          defaultValue={first?.body}
          placeholder="The fact, the reason, and how to apply it"
        />
      </Labeled>
      <Labeled label="Where it applies">
        <Select name="place" defaultValue={scopeKey(applies)} options={placeOptions(places, lists)} />
      </Labeled>
      <OneOf label="Kind" options={TYPE_OPTIONS} value={type} onChange={setType} />
      {memory?.origins.map((origin, index) => (
        <Fold key={JSON.stringify(origin)} open={!dropped.includes(index)}>
          <Quotation
            quoted={origin}
            onDrop={() => {
              setDropped([...dropped, index]);
            }}
          />
        </Fold>
      ))}
      {from !== undefined && <Quotation quoted={{ text: "", reference: from.reference, isQuoted: true }} />}
      <Labeled label={memory !== undefined && memory.origins.length > 0 ? "Another reason" : "Why"} hint="Optional.">
        <Textarea name="origin" rows={2} maxLength={LONGEST_ORIGIN} placeholder="What led to this" />
      </Labeled>
    </ModalForm>
  );
}
