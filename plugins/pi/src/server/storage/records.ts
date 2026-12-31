import * as Schema from "effect/Schema";
import type { DocumentAddress, DocumentCreate, DocumentRecord, StorageWrite } from "@earendil-works/pi-durable";

export const RecordType = Schema.Literals(["conversation", "entry", "task", "submission", "document"]);
export type RecordType = typeof RecordType.Type;

const Json = Schema.fromJsonString(Schema.Unknown);
const decode = Schema.decodeSync(Json);
const encode = Schema.encodeSync(Json);

type AnyAddress = DocumentAddress | DocumentCreate | DocumentRecord;

// SAFETY: Pi owns the shape of its records and reads them back as it wrote them, so they stay opaque JSON here.
// oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- names the record the caller asked for
export const parseRecord = <T>(text: string): T => decode(text) as T;
export const encodeRecord = (value: unknown): string => encode(value);

export function scopeColumns(scope: DocumentRecord["scope"]) {
  switch (scope.kind) {
    case "session":
      return { scope_kind: scope.kind, owner_id: 0 };
    case "conversation":
      return { scope_kind: scope.kind, owner_id: Number(scope.conversationId) };
    case "task":
      return { scope_kind: scope.kind, owner_id: Number(scope.taskId) };
  }
}

export const addressColumns = (address: AnyAddress) => ({
  kind: address.kind,
  family: address.key === undefined ? 0 : 1,
  key_value: address.key ?? "",
  ...scopeColumns(address.scope),
});

export const addressKey = (address: AnyAddress): string => {
  const columns = addressColumns(address);
  return encodeRecord([columns.kind, columns.scope_kind, columns.owner_id, columns.family, columns.key_value]);
};

/** Only a conversation document with full history keeps the revisions before its latest base. */
export const keepsOnlyCurrent = (record: DocumentRecord): boolean =>
  record.scope.kind !== "conversation" || record.history === "latest";

/** An ID that a record has, among all kinds of a session. */
export interface Claim {
  readonly id: number;
  readonly type: RecordType;
}
/** The one that a write claims, if it claims one. */
export function claimOf(write: StorageWrite): Claim | undefined {
  switch (write.type) {
    case "conversation":
    case "entry":
    case "task":
    case "submission":
      return { id: write.value.id, type: write.type };
    case "document.create":
    case "document.copy":
      return { id: write.record.id, type: "document" };
    case "document.change":
    case "document.retire":
      return undefined;
  }
}
