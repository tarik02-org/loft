import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";

/** None of them is for any. One alone was kept as a word before. */
const Chosen = Schema.Union([Schema.Array(Schema.String), Schema.String]).pipe(
  Schema.decodeTo(
    Schema.Array(Schema.String),
    SchemaTransformation.transform({
      decode: (kept) => (typeof kept !== "string" ? kept : kept === "" ? [] : [kept]),
      encode: (chosen) => chosen,
    }),
  ),
);

/** In which order each group of a list is. */
export const Order = Schema.Literals(["updated", "oldest", "repository"]);
export type Order = typeof Order.Type;

/** What somebody wants to see of their pull requests or issues. */
export const MyFilter = Schema.Struct({
  account: Chosen,
  repository: Chosen,
  words: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed(""))),
  /** `checks failing`: what it is about, and the value. */
  more: Schema.Array(Schema.String).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  order: Order.pipe(Schema.withDecodingDefaultKey(Effect.succeed("updated" as const))),
});
export type MyFilter = typeof MyFilter.Type;
export const NO_FILTER: MyFilter = { account: [], repository: [], words: "", more: [], order: "updated" };

interface Listed {
  readonly ref: { readonly repository: string };
  readonly updatedAt: number;
}
const byName = (one: string, other: string): number => one.toLowerCase().localeCompare(other.toLowerCase());
export const inOrder = <One extends Listed>(all: ReadonlyArray<One>, order: Order): ReadonlyArray<One> =>
  all.toSorted((one, other) =>
    order === "oldest"
      ? one.updatedAt - other.updatedAt
      : (order === "repository" ? byName(one.ref.repository, other.ref.repository) : 0) ||
        other.updatedAt - one.updatedAt,
  );
