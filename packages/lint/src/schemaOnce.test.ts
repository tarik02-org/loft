import { schemaOnce } from "./schemaOnce.ts";
import { holds } from "./testing/holds.ts";

const STORE = "packages/server/src/threads/ThreadStoreLive.ts";

holds("schema-once", schemaOnce, {
  taken: [
    [STORE, "const decode = Schema.decodeUnknownEffect(Row);"],
    [STORE, "const reader = (schema) => Schema.decodeEffect(schema);"],
  ],
  refused: [
    [STORE, "const read = (row) => Schema.decodeUnknownEffect(Row)(row);"],
    [STORE, "const read = (schema, row) => Schema.decodeEffect(schema)(row);"],
    [STORE, "function isRow(row) { return Schema.is(Row)(row); }"],
  ],
});
