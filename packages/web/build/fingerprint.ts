import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as JsonText from "@loft/utils/JsonText";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type * as Rpc from "effect/rpc/Rpc";
import * as RpcSchema from "effect/rpc/RpcSchema";
import type { Plugin } from "vite-plus";

import { own } from "./sources.ts";

/** Read by `src/connection/served.ts`. */
const NAME = "loft-api";

/** Where the requests are that the page makes: Loft's, and those of each of its plugins. */
const GROUPS = /\/(?:packages\/domain\/src\/LoftRpcs|plugins\/[\w-]+\/src\/\w+Rpcs)\.ts$/;
/** Of the halves that the page is made with, which are built apart from it. */
const ofPlugins = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const all = yield* Effect.forEach(yield* own, ({ folder }) => {
    const src = path.join(folder, "src");
    return Effect.map(fs.readDirectory(src), (names) => names.map((name) => path.join(src, name)));
  });
  return all.flat().filter((file) => GROUPS.test(file));
});

/** As it goes over the connection. */
const shapeOf = (schema: Schema.Constraint) => JsonText.of(Schema.toJsonSchemaDocument(Schema.toCodecJson(schema)));

const requestsIn = (module: unknown): ReadonlyArray<Rpc.AnyWithProps> =>
  Object.values(Predicate.isObject(module) ? module : {}).flatMap((one) =>
    (Predicate.isObject(one) || Predicate.isFunction(one)) &&
    Predicate.hasProperty(one, "requests") &&
    one.requests instanceof Map
      ? // SAFETY: only groups have that, and all of a group are made by `Rpc.make`.
        Array.from((one.requests as ReadonlyMap<string, Rpc.AnyWithProps>).values())
      : [],
  );

const describe = (file: string, { _tag, payloadSchema, successSchema, errorSchema }: Rpc.AnyWithProps) => {
  const isStream = RpcSchema.isStreamSchema(successSchema);
  const answers = isStream ? [successSchema.success, successSchema.error] : [successSchema];
  const shapes = [payloadSchema, ...answers, errorSchema].map(shapeOf);
  return `${GROUPS.exec(file)?.[0]} ${_tag} ${isStream} ${shapes.join(" ")}`;
};

/**
 * Leaves in the page what all its requests and their answers look like, as one hash. A page that is open looks at the one
 * that the server has by then: with the same hash, the two still understand each other, whatever else is new.
 */
export const fingerprint = (): Plugin => {
  let files: ReadonlyArray<string> = [];
  return {
    name: "loft:fingerprint",
    apply: "build",
    buildEnd() {
      files = [...this.getModuleIds()].filter((id) => GROUPS.test(id)).toSorted();
    },
    transformIndexHtml: {
      order: "post",
      handler: () =>
        Effect.gen(function* () {
          const digest = yield* Digest.Digest;
          const described = yield* Effect.forEach([...files, ...(yield* ofPlugins)], (file) =>
            Effect.map(
              Effect.promise((): Promise<unknown> => import(file)),
              (module) => requestsIn(module).map((rpc) => describe(file, rpc)),
            ),
          );
          const all = described.flat();
          if (all.length === 0) {
            return yield* Effect.die(new Error("The page makes no requests"));
          }
          const hash = yield* digest.digest(Digest.sha256, new TextEncoder().encode(all.join("\n")));
          return [{ tag: "meta", attrs: { name: NAME, content: Hex.encode(hash) }, injectTo: "head" as const }];
        }).pipe(Effect.provide([NodeCrypto.layer, NodeServices.layer]), Effect.runPromise),
    },
  };
};
