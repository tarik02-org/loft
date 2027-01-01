import * as Api from "@distilled.cloud/s3";
import { presignOperation } from "@distilled.cloud/s3/Presign";
import { upload as uploadInParts } from "@distilled.cloud/s3/Upload";
import type { PluginAction } from "@loft/domain/Access";
import { imageTypeOf } from "@loft/domain/Attachment";
import { mimeTypeOf } from "@loft/domain/mimeType";
import * as Tool from "@loft/engine/Tool";
import { Caller } from "@loft/plugin/server/Caller";
import { Equipment } from "@loft/plugin/server/Equipment";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import type { Intent } from "@loft/plugin/server/PluginTool";
import { ProjectFiles } from "@loft/plugin/server/ProjectFiles";
import { Tools } from "@loft/plugin/server/Tools";
import * as ByteSource from "@loft/utils/ByteSource";
import * as FileSize from "@loft/utils/FileSize";
import * as Iso from "@loft/utils/Iso";
import * as Plural from "@loft/utils/Plural";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { PLUGIN } from "../topics.ts";
import { isClosed } from "./closed.ts";
import { Connections } from "./Connections.ts";
import type { Reached } from "./Connections.ts";
import { keepsVersions, sourceOf, statOf, textIn } from "./objects.ts";
import type { ObjectFacts } from "./objects.ts";
import type { S3Refusal } from "./refusal.ts";

/** Objects and folders of one answer. */
const PAGE = 200;
/** Pages that are looked through for one answer, where all in them is closed. */
const MOST_PAGES = 20;
/** Of a text, in one answer, in bytes. */
const MOST_BYTES = 48_000;
/** What models take, as it is. Loft's own `read` makes larger ones fit. */
const LARGEST_IMAGE = 3_500_000;
const MOST_KEYS = 50;
/** S3 takes no longer ones, and with these a card still names each. */
const LONGEST_KEY = 1024;
const LONGEST_KEYS = 15_000;
const USUAL_MINUTES = 15;
const MOST_MINUTES = 60;
/** Two parts are sent at a time, and two more are read meanwhile. */
const PARTS = { partSize: 8 * 1024 * 1024, queueSize: 2 };

const action = (name: string, does: string) => PluginTool.makeAction({ plugin: PLUGIN, name, does });
const LIST = action("list", "list objects of *");
const READ = action("read", "read objects of *");
const DOWNLOAD = action("download", "copy an object from *");
const UPLOAD = action("upload", "copy a file to *");
const DELETE = action("delete", "delete from *");
const LINK = action("link", "make a public link to an object of *");

const BUCKET = Schema.String.annotate({ description: "By its name, as `s3__buckets` has it." });
/** With a line break in it, one could be taken for two where a person reads what goes. */
const Key = Schema.NonEmptyString.check(Schema.isMaxLength(LONGEST_KEY), Schema.isPattern(/^\P{Cc}*$/u));
const KEY = Key.annotate({ description: "The whole key, with the prefix of the bucket." });
const AT = Schema.optionalKey(
  Schema.String.annotate({ description: "An environment, or `workspace`. Without it, where your commands run." }),
);
const END = "One that ends with `/` is the folder to put it in.";

const Buckets = Schema.Struct({
  buckets: Schema.Array(
    Schema.Struct({
      bucket: Schema.String,
      connection: Schema.String,
      prefix: Schema.optionalKey(Schema.String),
      about: Schema.optionalKey(Schema.String),
    }),
  ),
  /** Of a connection that does not answer. */
  problems: Schema.optionalKey(Schema.Array(Schema.String)),
});
const Listed = Schema.Struct({
  folders: Schema.Array(Schema.String),
  objects: Schema.Array(
    Schema.Struct({ key: Schema.String, size: Schema.Finite, modifiedAt: Schema.NullOr(Schema.String) }),
  ),
  page: Schema.optionalKey(Schema.String),
});
const Stated = Schema.Struct({
  key: Schema.String,
  size: Schema.Finite,
  modifiedAt: Schema.NullOr(Schema.String),
  type: Schema.NullOr(Schema.String),
  etag: Schema.NullOr(Schema.String),
  storageClass: Schema.NullOr(Schema.String),
  metadata: Schema.Record(Schema.String, Schema.String),
});

/** `4.6 MB, 2026-01-31 18:05 UTC` */
const saidOf = ({ size, modifiedAt }: Pick<ObjectFacts, "size" | "modifiedAt">) =>
  [FileSize.say(size), ...(modifiedAt === null ? [] : [`${Iso.minute(modifiedAt).replace("T", " ")} UTC`])].join(", ");

const told = <A, R>(effect: Effect.Effect<A, S3Refusal | Tool.ToolFailure, R>) =>
  Effect.catchTag(effect, "S3Refusal", ({ detail }) => Effect.fail(Tool.failed(detail)));

/** The border of what is open there, for each key that an agent names. */
const mustBeOpen = ({ name, bucket, prefix, closed }: Reached, key: string) =>
  !key.startsWith(prefix)
    ? Effect.fail(Tool.failed(`Only what begins with \`${prefix}\` is open to you in ${name}`))
    : isClosed(closed, bucket, key)
      ? Effect.fail(Tool.failed(`${key} is among Loft's own files, which no agent can use`))
      : Effect.void;

/** What is known of an object before the person is asked. A key may be for writing alone, and then nobody can say. */
const seenAt = (place: Reached, key: string): Effect.Effect<ObjectFacts | "missing" | "unknown", S3Refusal> =>
  Effect.catchTag(statOf(place, key), "S3Refusal", (error) =>
    error.reason === "Missing" || error.reason === "Forbidden"
      ? Effect.succeed(error.reason === "Missing" ? ("missing" as const) : ("unknown" as const))
      : Effect.fail(error),
  );

const LOST = "It can't be brought back.";
const versionsSaid = (kept: boolean | undefined): string =>
  kept === true
    ? "The bucket keeps older versions."
    : kept === false
      ? LOST
      : "Loft can't tell whether the bucket keeps older versions. If not, it can't be brought back.";

const intent = ({ name, target, group }: Reached, detail: string, doubt?: string): Intent => ({
  target,
  group,
  detail: name === target ? detail : `${name}: ${detail}`,
  ...(doubt === undefined ? {} : { doubt }),
});
const asking = <Input>(
  of: PluginAction,
  intended: (input: Input) => Effect.Effect<Intent, Tool.ToolFailure, Caller>,
) => ({
  action: of,
  areInstances: true as const,
  of: (input: Input) => Effect.map(intended(input), (one) => [one]),
});

/** What agents do with buckets. Where nobody says otherwise, the person is asked before anything leaves or changes. */
export const tools = Tools.addMade(
  Effect.gen(function* () {
    const connections = yield* Connections;
    const equipment = yield* Equipment;
    const project = yield* ProjectFiles;

    const by = Effect.gen(function* () {
      const { projectId, threadId } = yield* Caller;
      return { threadId, rows: new Set((yield* equipment.here(projectId, threadId)).map(({ row }) => row)) };
    });
    const reach = (name: string) => told(Effect.flatMap(by, (one) => connections.reach(name, one)));
    const reachKey = Effect.fnUntraced(function* (name: string, key: string) {
      const place = yield* reach(name);
      yield* mustBeOpen(place, key);
      return place;
    });

    const buckets = PluginTool.make({
      name: "buckets",
      category: "read",
      description: "The S3 buckets that you can use, and what each is for.",
      input: Schema.Struct({}),
      output: Buckets,
      run: () =>
        Effect.map(Effect.flatMap(by, connections.reachable), ({ buckets: all, troubles }) => ({
          value: {
            buckets: all.map(({ name, group, prefix, about }) => ({
              bucket: name,
              connection: group,
              ...(prefix === "" ? {} : { prefix }),
              ...(about === "" ? {} : { about }),
            })),
            ...(troubles.length === 0 ? {} : { problems: troubles }),
          },
        })),
    });

    /** One page without what is closed. A page of nothing else is no answer, so the next one is looked at. */
    const pageOf = Effect.fnUntraced(function* (place: Reached, prefix: string, isDeep: boolean, first?: string) {
      let page = first;
      for (let looked = 1; ; looked += 1) {
        const found = yield* place.ask(
          Api.listObjectsV2({
            Bucket: place.bucket,
            Prefix: prefix,
            MaxKeys: PAGE,
            ...(isDeep ? {} : { Delimiter: "/" }),
            ...(page === undefined ? {} : { ContinuationToken: page }),
          }),
        );
        const isOpen = (key: string) => key.startsWith(place.prefix) && !isClosed(place.closed, place.bucket, key);
        const folders = (found.CommonPrefixes ?? []).flatMap(({ Prefix = "" }) => (isOpen(Prefix) ? [Prefix] : []));
        const objects = (found.Contents ?? []).flatMap(({ Key: key = "", Size = 0, LastModified }) =>
          isOpen(key) ? [{ key, size: Size, modifiedAt: LastModified?.getTime() ?? null }] : [],
        );
        page = found.IsTruncated === true ? found.NextContinuationToken : undefined;
        if (page === undefined || folders.length + objects.length > 0 || looked === MOST_PAGES) {
          return { folders, objects, ...(page === undefined ? {} : { page }) };
        }
      }
    });
    const list = PluginTool.make({
      name: "list",
      category: "read",
      description: "Lists what is in a bucket: folders, and objects with their sizes and times.",
      input: Schema.Struct({
        bucket: BUCKET,
        prefix: Schema.optionalKey(
          Schema.String.annotate({ description: "What the keys begin with: `logs/` for a folder." }),
        ),
        deep: Schema.optionalKey(
          Schema.Boolean.annotate({ description: "Also all that is in folders, without naming these." }),
        ),
        page: Schema.optionalKey(Schema.String.annotate({ description: "To go on, as an answer before said." })),
      }),
      output: Listed,
      asks: asking(LIST, ({ bucket, prefix }: { readonly bucket: string; readonly prefix?: string }) =>
        Effect.map(reach(bucket), (place) => intent(place, prefix ?? place.prefix)),
      ),
      run: ({ bucket, prefix: wanted, deep = false, page }) =>
        told(
          Effect.gen(function* () {
            const place = yield* reach(bucket);
            const prefix = wanted ?? place.prefix;
            yield* mustBeOpen(place, prefix);
            const found = yield* pageOf(place, prefix, deep, page);
            const objects = found.objects.map(({ key, size, modifiedAt }) => ({
              key,
              size,
              modifiedAt: modifiedAt === null ? null : Iso.of(modifiedAt),
            }));
            const lines = [...found.folders, ...found.objects.map((one) => `${one.key} (${saidOf(one)})`)];
            const more = found.page === undefined ? [] : [`[There are more. Go on with \`page\`: ${found.page}]`];
            return { value: { ...found, objects }, text: [...lines, ...more].join("\n") || "[Nothing is there]" };
          }),
        ),
    });

    const stat = PluginTool.make({
      name: "stat",
      category: "read",
      description: "What an object is: its size, type, time and metadata.",
      input: Schema.Struct({ bucket: BUCKET, key: KEY }),
      output: Stated,
      asks: asking(READ, ({ bucket, key }: { readonly bucket: string; readonly key: string }) =>
        Effect.map(reachKey(bucket, key), (place) => intent(place, key)),
      ),
      run: ({ bucket, key }) =>
        told(
          Effect.gen(function* () {
            const facts = yield* statOf(yield* reachKey(bucket, key), key);
            const modifiedAt = facts.modifiedAt === null ? null : Iso.of(facts.modifiedAt);
            return { value: { ...facts, key, modifiedAt } };
          }),
        ),
    });

    const read = PluginTool.make({
      name: "read",
      category: "read",
      description: `Reads a text or an image from a bucket. A text is cut at ${FileSize.say(MOST_BYTES)}.`,
      input: Schema.Struct({
        bucket: BUCKET,
        key: KEY,
        from: Schema.optionalKey(
          Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).annotate({
            description: "The byte to begin with, from 0 on.",
          }),
        ),
        bytes: Schema.optionalKey(
          Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MOST_BYTES })).annotate({
            description: "How many at most.",
          }),
        ),
      }),
      asks: asking(READ, ({ bucket, key }: { readonly bucket: string; readonly key: string }) =>
        Effect.map(reachKey(bucket, key), (place) => intent(place, key)),
      ),
      run: ({ bucket, key, from = 0, bytes: most = MOST_BYTES }) =>
        told(
          Effect.gen(function* () {
            const place = yield* reachKey(bucket, key);
            const facts = yield* statOf(place, key);
            const { size } = facts;
            if (from >= size) {
              return size === 0 ? "[It is empty]" : `[It has ${size} bytes]`;
            }
            const source = sourceOf(place, key, facts);
            const length = Math.min(most, size - from);
            const bytes = yield* Stream.mkUint8Array(source.read(from, length));
            const mimeType = from === 0 ? imageTypeOf(bytes) : undefined;
            if (mimeType !== undefined && size <= LARGEST_IMAGE) {
              const whole = length === size ? bytes : yield* Stream.mkUint8Array(ByteSource.content(source));
              return { text: `${key} (${saidOf(facts)})`, images: [{ mimeType, bytes: whole }] };
            }
            const part = textIn(bytes, from + length === size);
            if (part === undefined) {
              return yield* Tool.failed(
                `${key} is ${mimeType === undefined ? "no text" : "too large an image"} (${saidOf(facts)}). Copy it with \`s3__download\` to look at it.`,
              );
            }
            const begin = from + part.skipped;
            const next = begin + part.length;
            return next >= size
              ? part.text
              : `${part.text}\n[Bytes ${begin} to ${next - 1} of ${size}. Go on with \`from\`: ${next}]`;
          }),
        ),
    });

    const download = PluginTool.make({
      name: "download",
      category: "dangerous",
      description: "Copies an object from a bucket to an environment or `workspace`.",
      input: Schema.Struct({
        bucket: BUCKET,
        key: KEY,
        at: AT,
        to: Schema.NonEmptyString.annotate({ description: END }),
      }),
      leavable: true,
      // The same bytes at the same place.
      mayRepeat: true,
      asks: asking(
        DOWNLOAD,
        ({
          bucket,
          key,
          at,
          to,
        }: {
          readonly bucket: string;
          readonly key: string;
          readonly at?: string;
          readonly to: string;
        }) =>
          told(
            Effect.gen(function* () {
              const place = yield* reachKey(bucket, key);
              const { size } = yield* statOf(place, key);
              const where = `${at === undefined ? "" : `${at}: `}${PosixPath.inFolder(to, key)}`;
              return intent(place, `${key} (${FileSize.say(size)}) → ${where}`);
            }),
          ),
      ),
      run: ({ bucket, key, at, to }, { callId }) =>
        told(
          Effect.gen(function* () {
            const place = yield* reachKey(bucket, key);
            const facts = yield* statOf(place, key);
            const { read: readFrom } = sourceOf(place, key, facts);
            const path = PosixPath.inFolder(to, key);
            yield* project.put(
              { at, path },
              {
                size: facts.size,
                read: (offset, length) =>
                  Stream.catchTag(readFrom(offset, length), "S3Refusal", (error) => Stream.fail(Tool.toFailure(error))),
              },
              callId,
            );
            return `Copied ${FileSize.say(facts.size)} to ${path}`;
          }),
        ),
    });

    const upload = PluginTool.make({
      name: "upload",
      category: "dangerous",
      description:
        "Copies a file from an environment or `workspace` to a bucket, as a new object or over the one that is there.",
      input: Schema.Struct({
        bucket: BUCKET,
        at: AT,
        from: Schema.NonEmptyString,
        key: Key.annotate({ description: `The whole key, with the prefix of the bucket. ${END}` }),
      }),
      leavable: true,
      // The same bytes at the same place.
      mayRepeat: true,
      asks: asking(
        UPLOAD,
        ({
          bucket,
          at,
          from,
          key: wanted,
        }: {
          readonly bucket: string;
          readonly at?: string;
          readonly from: string;
          readonly key: string;
        }) =>
          told(
            Effect.gen(function* () {
              const key = PosixPath.inFolder(wanted, from);
              const place = yield* reachKey(bucket, key);
              const seen = yield* seenAt(place, key);
              const detail = `${at === undefined ? "" : `${at}: `}${from} → ${key}`;
              if (seen === "missing") {
                return intent(place, detail);
              }
              const kept = versionsSaid(yield* keepsVersions(place));
              return intent(
                place,
                detail,
                seen === "unknown"
                  ? `Loft can't tell whether ${key} exists already. If it does, it is replaced. ${kept}`
                  : `${key} exists already (${saidOf(seen)}) and is replaced. ${kept}`,
              );
            }),
          ),
      ),
      run: ({ bucket, at, from, key: wanted }, { callId }) =>
        told(
          Effect.gen(function* () {
            const key = PosixPath.inFolder(wanted, from);
            const place = yield* reachKey(bucket, key);
            const source = yield* project.take({ at, path: from }, callId);
            const { bucket: Bucket } = place;
            const Body = ByteSource.content(source);
            yield* place.ask(uploadInParts({ Bucket, Key: key, Body, ContentType: mimeTypeOf(key) }, PARTS), key);
            return `Copied ${FileSize.say(source.size)} to ${key} in ${place.name}`;
          }).pipe(Effect.scoped),
        ),
    });

    const remove = PluginTool.make({
      name: "delete",
      category: "dangerous",
      description: "Deletes objects from a bucket. A folder is gone once all in it are: name each.",
      input: Schema.Struct({
        bucket: BUCKET,
        keys: Schema.Array(Key).check(
          Schema.isMinLength(1),
          Schema.isMaxLength(MOST_KEYS),
          Schema.makeFilter(
            (keys) =>
              keys.join("\n").length <= LONGEST_KEYS || "These are too many for the person to look at: name fewer",
          ),
        ),
      }),
      asks: asking(DELETE, ({ bucket, keys }: { readonly bucket: string; readonly keys: ReadonlyArray<string> }) =>
        told(
          Effect.gen(function* () {
            const place = yield* reach(bucket);
            yield* Effect.forEach(keys, (key) => mustBeOpen(place, key), { discard: true });
            const seen = yield* Effect.forEach(keys, (key) => seenAt(place, key), { concurrency: 8 });
            const missing = keys.find((_, at) => seen[at] === "missing");
            if (missing !== undefined) {
              return yield* Tool.failed(`There is no ${missing} in ${place.name}, and nothing was deleted`);
            }
            const lines = keys.map((key, at) => {
              const facts = seen[at];
              return typeof facts === "object" ? `${key} (${saidOf(facts)})` : key;
            });
            return intent(place, lines.join("\n"), versionsSaid(yield* keepsVersions(place)));
          }),
        ),
      ),
      run: ({ bucket, keys }) =>
        told(
          Effect.gen(function* () {
            const place = yield* reach(bucket);
            // All of them before the first one goes.
            yield* Effect.forEach(keys, (key) => mustBeOpen(place, key), { discard: true });
            yield* Effect.forEach(keys, (key) => place.ask(Api.deleteObject({ Bucket: place.bucket, Key: key }), key), {
              discard: true,
            });
            return `Deleted ${keys.length === 1 ? keys.join("") : Plural.count(keys.length, "object")} from ${place.name}`;
          }),
        ),
    });

    const link = PluginTool.make({
      name: "link",
      category: "dangerous",
      description:
        "Makes a link by which anybody can download an object for a while. Not for your own use: copy it with `s3__download`.",
      rareFor: "a link to an object in an S3 bucket",
      input: Schema.Struct({
        bucket: BUCKET,
        key: KEY,
        minutes: Schema.optionalKey(
          Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MOST_MINUTES })).annotate({
            description: `For how long: ${USUAL_MINUTES}, at most ${MOST_MINUTES}.`,
          }),
        ),
      }),
      asks: asking(
        LINK,
        ({
          bucket,
          key,
          minutes = USUAL_MINUTES,
        }: {
          readonly bucket: string;
          readonly key: string;
          readonly minutes?: number;
        }) =>
          told(
            Effect.gen(function* () {
              const place = yield* reachKey(bucket, key);
              const { size } = yield* statOf(place, key);
              return intent(
                place,
                `${key} (${FileSize.say(size)})`,
                `Anyone with the link can download it for ${Plural.count(minutes, "minute")}.`,
              );
            }),
          ),
      ),
      run: ({ bucket, key, minutes = USUAL_MINUTES }) =>
        told(
          Effect.gen(function* () {
            const place = yield* reachKey(bucket, key);
            const { url } = yield* place.ask(
              presignOperation(Api.getObject)({ Bucket: place.bucket, Key: key, expiresIn: minutes * 60 }),
              key,
            );
            return `${url}\n[Good for ${Plural.count(minutes, "minute")}]`;
          }),
        ),
    });

    return {
      instructions:
        "S3 buckets are the person's, and may be of production: change there only what they asked. `s3__buckets` names them.",
      tools: [buckets, list, stat, read, download, upload, remove, link],
    };
  }),
);
