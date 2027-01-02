import type { DocumentContent, DocumentRecord } from "@earendil-works/pi-durable";
import * as BinaryParts from "@loft/utils/BinaryParts";

import type { Batch } from "./batch.ts";
import { addressColumns, encodeEntry, encodeRecord, keepsOnlyCurrent } from "./records.ts";

/** Of what is written several times, the last stays, as if it were written one after another. */
const lastOf = <Value extends { readonly id: number }>(values: ReadonlyArray<Value>): ReadonlyArray<Value> => [
  ...new Map(values.map((value) => [value.id, value])).values(),
];

/** A document as a batch leaves it. */
export interface DocumentAfter {
  readonly id: number;
  readonly record: DocumentRecord;
  /** Whether the record is another one by it, and not only the content. */
  readonly isRecorded: boolean;
  readonly isRetired: boolean;
  readonly content: DocumentContent | undefined;
}

/** What a batch that was checked leaves in each table. */
export const rowsOf = (
  { writes, claims }: Pick<Batch, "writes" | "claims">,
  documents: ReadonlyArray<DocumentAfter>,
) => {
  const entries = writes.flatMap((write) => {
    if (write.type !== "entry") {
      return [];
    }
    const { id, conversationId, head = null } = write.value;
    const { rest, parts } = BinaryParts.takeOut(encodeEntry(write.value));
    return [{ row: { id, conversation_id: conversationId, head, record: rest }, parts }];
  });
  return {
    recordIds: lastOf(claims).map(({ id, type }) => ({ id, record_type: type })),
    conversations: writes.flatMap((write) =>
      write.type === "conversation"
        ? [
            {
              id: write.value.id,
              owner_conversation_id: write.value.owner?.conversationId ?? null,
              owner_task_id: write.value.owner?.taskId ?? null,
              record: encodeRecord(write.value),
            },
          ]
        : [],
    ),
    entries: entries.map(({ row }) => row),
    parts: entries.flatMap(({ row, parts }) => parts.map((part) => ({ ...part, line: row.id }))),
    tasks: lastOf(writes.flatMap((write) => (write.type === "task" ? [write.value] : []))).map((task) => ({
      id: task.id,
      conversation_id: task.conversationId,
      kind: task.kind,
      status: task.state.status,
      abort_requested: task.abortRequested,
      background: task.background,
      record: encodeRecord(task),
    })),
    submissions: lastOf(writes.flatMap((write) => (write.type === "submission" ? [write.value] : []))).map(
      (submission) => ({
        id: submission.id,
        conversation_id: submission.conversationId,
        request_id: submission.requestId ?? null,
        status: submission.status,
        record: encodeRecord(submission),
      }),
    ),
    documents: documents.flatMap(({ id, record, isRecorded }) =>
      isRecorded
        ? [
            {
              id,
              ...addressColumns(record),
              created_at: record.createdAt,
              retired_at: record.retiredAt ?? null,
              record: encodeRecord(record),
            },
          ]
        : [],
    ),
    revisions: documents.flatMap(({ id, record, content, isRetired }) =>
      content === undefined || (isRetired && keepsOnlyCurrent(record))
        ? []
        : [
            {
              document_id: id,
              kind: content.kind,
              version: content.version,
              content: encodeRecord(content.kind === "base" ? content.value : content.ops),
            },
          ],
    ),
    /** Documents whose revisions from before this batch go. */
    replaced: documents.flatMap(({ id, record, content, isRetired }) =>
      keepsOnlyCurrent(record) && (content?.kind === "base" || isRetired) ? [id] : [],
    ),
  };
};
export type BatchRows = ReturnType<typeof rowsOf>;
