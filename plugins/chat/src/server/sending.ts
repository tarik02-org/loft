import { ask } from "@loft/database/Store";
import { IMAGE_BEGIN, imageTypeOf } from "@loft/domain/Attachment";
import type { CallId } from "@loft/domain/CallId";
import { withMentionLinks } from "@loft/domain/mentionTags";
import { mimeTypeOf } from "@loft/domain/mimeType";
import type { PictureSent } from "@loft/domain/Request";
import type { ThreadId } from "@loft/domain/Thread";
import * as Tool from "@loft/engine/Tool";
import { Caller } from "@loft/plugin/server/Caller";
import { ProjectFiles } from "@loft/plugin/server/ProjectFiles";
import type { NamedFile } from "@loft/plugin/server/ProjectFiles";
import { Threads } from "@loft/plugin/server/Threads";
import * as ByteSource from "@loft/utils/ByteSource";
import * as Excerpt from "@loft/utils/Excerpt";
import * as FileSize from "@loft/utils/FileSize";
import * as PosixPath from "@loft/utils/PosixPath";
import type { File } from "effect/chat/ChatAdapter";
import { Chat } from "effect/chat/Chat";
import type { ChatError } from "effect/chat/ChatError";
import * as Arr from "effect/Array";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import { identity } from "effect/Function";
import * as Stream from "effect/Stream";

import { SENT } from "../Sent.ts";
import { landing } from "../contract/landing.ts";
import type { ChatConnection } from "../contract/Connections.ts";
import { makeCalling, withOnly } from "./calling.ts";
import { ChatStore } from "./ChatStore.ts";
import type { OpenPlace } from "./firstPlaces.ts";
import { makeLines } from "./lines.ts";
import type { LinesOptions } from "./lines.ts";
import { openBelow } from "./openBelow.ts";
import { threadAt } from "./store/ties.ts";
import { targetOf } from "./targets.ts";
import { givenIn } from "./telling.ts";
import { makeTurnNow } from "./turnNow.ts";

/** Of one call. All of them are in memory until they are there. */
const MOST_BYTES = 50 * 1024 * 1024;

export interface Sent {
  readonly to: string;
  readonly files: ReadonlyArray<NamedFile>;
  readonly text: string;
}

const namesOf = (files: ReadonlyArray<Pick<File, "name">>) => files.map(({ name }) => name).join(", ");

const markOf = (bytes: Uint8Array) =>
  Effect.flatMap(Digest.Digest, (digest) => digest.digestHex(Digest.sha256, bytes)).pipe(
    Effect.provide(Digest.layerWebCrypto),
  );

const whyNot = ({ retry }: ChatError): string => {
  switch (retry) {
    case "denied":
      return "The service does not take it, and would not as it is.";
    case "retry":
      return "The service takes nothing now. Try it later.";
    case "uncertain":
      return "Nobody knows whether it got there, so do not send it again before somebody has said that it did not.";
  }
};

interface SendingOptions extends LinesOptions {
  readonly placesFor: (id: ThreadId) => Effect.Effect<ReadonlyArray<OpenPlace>>;
}

/** Sends files of an agent to a place of its thread. Where it may write is decided as for a reply. */
export const makeSending = Effect.fn("makeSending")(function* ({ placesFor, ...options }: SendingOptions) {
  const store = yield* ChatStore;
  const project = yield* ProjectFiles;
  const threads = yield* Threads;
  const callingIn = yield* makeCalling();
  const turnOf = yield* makeTurnNow();

  const placeFor = Effect.fnUntraced(function* (threadId: ThreadId, to: string) {
    const turn = yield* Effect.catchTag(turnOf(threadId), "NotFound", () => Tool.failed("The thread is gone."));
    const nothing = { isInChannel: false, on: undefined, quote: undefined, forwards: undefined, reaction: undefined };
    const target = targetOf({ to, text: "", ...nothing }, turn, yield* placesFor(threadId));
    if (target._tag !== "Place") {
      return yield* Tool.failed(target._tag === "Refused" ? target.why : `"${to}" is no place.`);
    }
    const { tie } = target;
    const connection = (yield* options.connections).find(({ id }) => id === tie.connectionId);
    if (connection === undefined) {
      return yield* Tool.failed(`The service of "${tie.name}" is not connected now.`);
    }
    if (!connection.adapter.descriptor.capabilities.has("files")) {
      return yield* Tool.failed(`${connection.serviceName} takes no files from the bot.`);
    }
    return { tie, turn, connection };
  });

  /** All that can be found wrong before the first one is there. */
  const lookAt = Effect.fnUntraced(function* (
    { serviceName, adapter }: ChatConnection,
    files: ReadonlyArray<NamedFile>,
    callId: CallId,
  ) {
    const most = Math.min(MOST_BYTES, adapter.descriptor.limits.uploadBytes);
    const all = yield* Effect.forEach(
      files,
      Effect.fnUntraced(function* (file) {
        const source = yield* project.take(file, callId);
        const name = Excerpt.line(PosixPath.name(file.path));
        if (source.size === 0) {
          return yield* Tool.failed(`${file.path} is empty.`);
        }
        const picture = imageTypeOf(yield* Stream.mkUint8Array(source.read(0, Math.min(source.size, IMAGE_BEGIN))));
        return { file, name, source, picture, contentType: picture ?? mimeTypeOf(name) };
      }),
    );
    const said = ({ file, source }: (typeof all)[number]) => `${file.path} (${FileSize.say(source.size)})`;
    const large = all.filter(({ source }) => source.size > most);
    if (large.length > 0) {
      return yield* Tool.failed(
        `Too large for ${serviceName}, which gets files of up to ${FileSize.say(most)} from here: ${large.map(said).join(", ")}. Nothing was sent.`,
      );
    }
    if (all.reduce((sum, { source }) => sum + source.size, 0) > MOST_BYTES) {
      return yield* Tool.failed(
        `Together these are more than ${FileSize.say(MOST_BYTES)}: ${all.map(said).join(", ")}. Nothing was sent. Send them in several calls.`,
      );
    }
    return all;
  });

  /** Where the person can look at it, as its row in the files of the project does. */
  const seenAt = Effect.fnUntraced(function* (file: NamedFile, callId: CallId) {
    const { projectId } = yield* Caller;
    return yield* project.named(file, callId).pipe(
      Effect.map((address) => ({ projectId, ...address })),
      Effect.catchTag("ToolFailure", () => Effect.succeed(null)),
    );
  });

  return {
    /** What the person is told of it before they decide. */
    foresee: Effect.fn("Sending.foresee")(function* ({ to, files }: Sent, callId: CallId) {
      const { threadId } = yield* Caller;
      const { tie, connection } = yield* placeFor(threadId, to);
      const all = yield* lookAt(connection, files, callId);
      const pictures = yield* Effect.forEach(
        all.filter(({ picture }) => picture !== undefined),
        Effect.fnUntraced(function* ({ file, name, source }) {
          const mark = yield* markOf(yield* Stream.mkUint8Array(ByteSource.content(source)));
          return { name, mark, file: yield* seenAt(file, callId) } satisfies PictureSent;
        }),
      );
      return {
        called: tie.called,
        names: all.map(({ name, source }) => `${name} (${FileSize.say(source.size)})`),
        pictures,
      };
    }, Effect.scoped),

    /** Sends them, and answers with what the agent is told. */
    send: Effect.fn("Sending.send")(function* ({ to, files, text }: Sent, callId: CallId) {
      const { threadId } = yield* Caller;
      const { tie, turn, connection } = yield* placeFor(threadId, to);
      const all = yield* lookAt(connection, files, callId);
      const whole = yield* Effect.forEach(
        all,
        Effect.fnUntraced(function* ({ name, contentType, source }) {
          const content = yield* Stream.mkUint8Array(ByteSource.content(source));
          return { name, contentType, content } satisfies File;
        }),
      );
      const { lineOf } = yield* makeLines(options).pipe(Effect.provideService(ChatStore, store));
      const line = yield* lineOf(tie);
      if (line === undefined) {
        return yield* Tool.failed(`The service of "${tie.name}" is not connected now.`);
      }
      const { filesPerMessage } = connection.adapter.descriptor.limits;
      const messages = connection.together?.(whole) ?? Arr.chunksOf(whole, filesPerMessage);
      const { place } = tie;
      const calling = yield* callingIn(
        connection,
        { tie, place },
        withOnly(withMentionLinks(text, true), givenIn(turn)),
      );
      const thread = threadAt(place);
      const posted: Array<string> = [];
      const there: Array<File> = [];
      const note = Effect.fnUntraced(function* () {
        if (posted.length === 0) {
          return;
        }
        const begins = Excerpt.start(Excerpt.line(text === "" ? namesOf(whole) : text), 120);
        const id = yield* ask(
          store.replies.add({ threadId, tieId: tie.id, place, position: null, nth: 0, state: "sent", begins }),
        );
        yield* ask(store.replies.posted(id, posted));
        yield* ask(store.written.add(tie.connectionId, place, posted));
        yield* ask(store.ties.pays(tie.id, turn.ordinal));
        const got = there.map(({ name, content }) => ({ name, size: content.length }));
        yield* threads.add(threadId, [{ key: `sent:${callId}`, item: SENT.make({ called: tie.called, files: got }) }], {
          wakes: false,
          remember: Effect.void,
        });
      });
      yield* Effect.forEach(
        messages,
        (some, nth) =>
          Effect.gen(function* () {
            const chat = yield* Chat;
            const { id } = yield* chat
              .post(thread, { markdown: nth === 0 ? calling.text : "", files: some })
              .pipe(nth === 0 && calling.users.length > 0 ? connection.notifying(calling.users) : identity);
            posted.push(id);
            there.push(...some);
            yield* tie.isFirst ? openBelow(store, connection, thread, id, threadId) : Effect.void;
          }),
        { discard: true },
      ).pipe(
        Effect.provideContext(line.services),
        Effect.tapError((error) => Effect.logWarning("Files did not get to a chat", { threadId, error })),
        Effect.catchTag("ChatError", (error) => {
          const missing = whole.filter((file) => !there.includes(file));
          return Tool.failed(
            `${there.length === 0 ? "" : `These are there: ${namesOf(there)}. `}Not sent: ${namesOf(missing)}. ${whyNot(error)}`,
          );
        }),
        Effect.onExit(note),
        landing,
      );
      return `Sent to "${tie.name}": ${namesOf(whole)}.`;
    }, Effect.scoped),
  };
});
