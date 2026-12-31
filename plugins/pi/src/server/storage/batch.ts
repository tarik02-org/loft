import type { DocumentContent, DocumentCreate, DocumentRecord, StorageWrite } from "@earendil-works/pi-durable";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { addressKey, claimOf } from "./records.ts";
import type { Claim, RecordType } from "./records.ts";

export type DocumentSource = Extract<StorageWrite, { readonly type: "document.copy" }>["source"];
/** What one batch does to one document. It may be made and retired at once. */
interface Command {
  readonly what:
    | { readonly kind: "create"; readonly record: DocumentCreate; readonly content: DocumentContent }
    | { readonly kind: "copy"; readonly record: DocumentCreate; readonly source: DocumentSource }
    | { readonly kind: "change"; readonly content: DocumentContent }
    | { readonly kind: "none" };
  readonly retire: boolean;
}

/** A batch Pi must be told it may not store. Any other failure is the database's and fails the session. */
export class BatchRefused extends Schema.TaggedError<BatchRefused>()("BatchRefused", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}
const refused = (message: string) => new BatchRefused({ message });

/** A batch by what it does. */
export interface Batch {
  readonly writes: readonly StorageWrite[];
  /** The IDs that it takes for its records, in order. */
  readonly claims: ReadonlyArray<Claim>;
  /** By their IDs. */
  readonly documents: ReadonlyMap<number, Command>;
}

/** Looks through a batch, before anything is asked of the database. */
export const readBatch = Effect.fnUntraced(function* (
  writes: readonly StorageWrite[],
): Effect.fn.Return<Batch, BatchRefused> {
  const documents = new Map<number, Command>();
  const commandOf = (id: number): Command => documents.get(id) ?? { what: { kind: "none" }, retire: false };
  for (const write of writes) {
    switch (write.type) {
      case "document.create":
      case "document.copy":
      case "document.change": {
        const id = write.type === "document.change" ? write.id : write.record.id;
        const { what, retire } = commandOf(id);
        if (what.kind !== "none") {
          return yield* refused(`Document ${id} has more than one content command`);
        }
        documents.set(id, { what: wantedOf(write), retire });
        break;
      }
      case "document.retire": {
        const { what, retire } = commandOf(write.id);
        if (retire) {
          return yield* refused(`Document ${write.id} is retired more than once`);
        }
        documents.set(write.id, { what, retire: true });
        break;
      }
      case "conversation":
      case "entry":
      case "task":
      case "submission":
        break;
    }
  }
  return { writes, claims: writes.flatMap((write) => claimOf(write) ?? []), documents };
});

const wantedOf = (
  write: Extract<StorageWrite, { readonly type: "document.create" | "document.copy" | "document.change" }>,
): Command["what"] => {
  switch (write.type) {
    case "document.create":
      return { kind: "create", record: write.record, content: write.content };
    case "document.copy":
      return { kind: "copy", record: write.record, source: write.source };
    case "document.change":
      return { kind: "change", content: write.content };
  }
};

/** The stored state a batch is checked against. */
export interface StoredState {
  readonly recordTypes: ReadonlyMap<number, RecordType>;
  readonly documents: ReadonlyMap<number, DocumentRecord>;
  /** The version of each document's latest revision. */
  readonly versions: ReadonlyMap<number, number>;
  /** The addresses (`addressKey`) that have a current document. */
  readonly occupied: ReadonlySet<string>;
}

/** Refuses a batch that does not go with what is stored. */
export const checkBatch = Effect.fnUntraced(function* ({ claims, documents }: Batch, state: StoredState) {
  yield* checkIds(claims, state);
  yield* checkDocuments(documents, state);
});

const checkIds = Effect.fnUntraced(function* (claims: ReadonlyArray<Claim>, { recordTypes }: StoredState) {
  const claimed = new Map<number, RecordType>();
  for (const { id, type } of claims) {
    const stored = recordTypes.get(id);
    const earlier = claimed.get(id);
    const isMutable = type === "task" || type === "submission";
    if (stored !== undefined && !(isMutable && stored === type)) {
      return yield* refused(`ID ${id} already belongs to ${stored}`);
    }
    if (earlier !== undefined && !(isMutable && earlier === type)) {
      return yield* refused(`ID ${id} is written more than once`);
    }
    claimed.set(id, type);
  }
});

const checkDocuments = Effect.fnUntraced(function* (documents: Batch["documents"], state: StoredState) {
  const live = new Map<string, number>();
  for (const [id, { what, retire }] of documents) {
    if (what.kind === "copy" && documents.has(what.source.id)) {
      return yield* refused(`Document copy ${id} source is changed in the copy batch`);
    }
    const stored = state.documents.get(id);
    const created = "record" in what ? what.record : undefined;
    if (created !== undefined && stored !== undefined) {
      return yield* refused(`Document ${id} already exists`);
    }
    const target = created ?? stored ?? (yield* refused(`Unknown document: ${id}`));
    if (stored?.retiredAt !== undefined) {
      return yield* refused(`Document ${id} is retired`);
    }
    if ("content" in what && what.content.kind === "delta") {
      const version = state.versions.get(id);
      if (version === undefined) {
        return yield* refused(`Document ${id} delta has no base`);
      }
      if (version !== what.content.version) {
        return yield* refused(`Document ${id} version transition requires a base`);
      }
    }
    if (created === undefined && !retire) {
      continue;
    }
    const key = addressKey(target);
    const before = live.get(key) ?? (state.occupied.has(key) ? 1 : 0);
    live.set(key, before + (retire && stored !== undefined ? -1 : 0) + (created !== undefined && !retire ? 1 : 0));
  }
  if ([...live.values()].some((count) => count > 1)) {
    return yield* refused("Document address already has a current incarnation");
  }
});
