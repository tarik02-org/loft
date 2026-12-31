import type { AttachmentId } from "@loft/domain/Attachment";
import type { Foreign } from "@loft/domain/accessWords";
import type { CallId } from "@loft/domain/CallId";
import type { ProjectId } from "@loft/domain/Project";
import type { Answer, Ask, Request, RequestId } from "@loft/domain/Request";
import type { Cursor, ThreadEvent, ThreadId, Via } from "@loft/domain/Thread";
import type { Forwarded } from "@loft/domain/Who";
import type { NotFound, Rejected } from "@loft/domain/error";
import type { Before, WrittenIn } from "./Work.ts";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Stream from "effect/Stream";

/** What the person wrote somewhere else than in the app. */
export interface PersonsMessage {
  readonly text: string;
  /** Of `keep` of `Work`. */
  readonly attachmentIds?: ReadonlyArray<AttachmentId>;
  readonly via: Via;
  /** What others had written there before. */
  readonly before?: ReadonlyArray<Before>;
  /** Set where they only passed it on. The text quotes it then. */
  readonly forwarded?: Forwarded;
  readonly place?: WrittenIn;
  /** A thread gets one with the same key once, and the item that it becomes has it as `sentAs`, behind the plugin's ID. */
  readonly key: string;
}

/** All that an approval says beside the agent's own words. Whoever is asked has to see all of it. */
export interface ApprovalWords {
  /** Goes after "Allow it to". */
  readonly does: string;
  /** What it is about, in a line, if a plugin says that. */
  readonly about: string | undefined;
  /** Where the work begins in an environment that is brought in. */
  readonly startsIn: string | undefined;
  /** What an account at a site is made with, each with its name. Of a password only that there is a new one. */
  readonly account: ReadonlyArray<readonly [name: string, value: string]>;
  /** What is not certain about it. */
  readonly doubt: string | undefined;
  /** Why an approver has left it to the person. */
  readonly unsure: string | undefined;
  /** The fingerprint of a host that Loft does not know. */
  readonly hostKey: string | undefined;
  /** The files that a key may open, if several have the same key: it is one of them. */
  readonly files: ReadonlyArray<string>;
  /** The environment, where the agent has not said that itself. */
  readonly at: string | undefined;
}

/** A secret goes no other way than through the app. */
export type PersonsAnswer = Exclude<Answer, { readonly _tag: "Given" }>;

/**
 * What the person who uses Loft does from somewhere else than the app, such as a chat. It is their own word: an agent
 * does for it all that it does for them in the app, and an approval counts. So a plugin uses it only for what it has
 * proved to be theirs, by an account that they have linked in the app, and never by a name or by what a text says. For
 * all others there is `Work`.
 *
 * Within a transaction of the plugin, `begin` and `say` are a part of that: the agent begins once all is stored.
 */
export class Person extends Context.Service<
  Person,
  {
    /** Begins a thread, with the model that settings say for new ones there, or that the last thread has. */
    readonly begin: (thread: {
      readonly projectId: ProjectId;
      readonly message: PersonsMessage;
      /** What it is called; by its message without one. */
      readonly title?: string;
    }) => Effect.Effect<ThreadId, NotFound | Rejected>;
    /** Says something in a thread that is there. */
    readonly say: (id: ThreadId, message: PersonsMessage) => Effect.Effect<void, NotFound | Rejected>;
    /**
     * Stops the agent with all that it has going, if it is at something from a place. Nothing becomes of what still waits
     * from there.
     */
    readonly stop: (id: ThreadId, place: WrittenIn) => Effect.Effect<void, NotFound>;
    /**
     * What a thread says after a place in it, or from its last turns on, and then all that follows, also what is just
     * being written. What the agent says is whole there, and other long texts are cut. It fails once the thread is gone.
     */
    readonly follow: (id: ThreadId, after: Cursor | null) => Stream.Stream<ThreadEvent, NotFound>;
    /** What waits for the person's answer in all threads, now and after each change. */
    readonly asked: Stream.Stream<ReadonlyArray<Request>>;
    readonly request: (id: RequestId) => Effect.Effect<Request, NotFound>;
    /**
     * The places of this plugin that a turn is from, also that of a subagent, each with the thread that goes on there: the
     * last turn, or the one of a call. One that works for another thread has those of that one, until the person writes to
     * it themselves.
     */
    readonly placesOf: (
      turn: Pick<Request, "threadId"> & { readonly callId?: CallId | undefined },
    ) => Effect.Effect<ReadonlyArray<WrittenIn & { readonly threadId: ThreadId }>>;
    /**
     * Has the person told that a thread is done with its last turn, also where they did not begin it: its agent had
     * something to say to somebody, and it got nowhere.
     */
    readonly hears: (id: ThreadId) => Effect.Effect<void>;
    /** The first answer counts, and it must fit what was asked. */
    readonly answer: (id: RequestId, answer: PersonsAnswer) => Effect.Effect<void, NotFound | Rejected>;
    /**
     * What an approval says. `foreign` writes each word in it that comes from outside or from an agent: none may be drawn,
     * or be taken for one of Loft.
     */
    readonly describe: (
      ask: Extract<Ask, { readonly _tag: "Approval" }>,
      foreign: Foreign,
    ) => Effect.Effect<ApprovalWords>;
    /** Where the person opens a thread in the app. */
    readonly linkTo: (id: ThreadId) => string;
  }
>()("@loft/plugin/server/Person") {}
