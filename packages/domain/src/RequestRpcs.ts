import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { AttachmentId } from "./Attachment.ts";
import { ByHand, ByHandId } from "./ByHand.ts";
import { CredentialRef } from "./Credential.ts";
import { NotFound, Rejected } from "./error.ts";
import { LevelChoice } from "./Level.ts";
import { SentCredential } from "./MessageCredential.ts";
import { GiveTag, MayAsk, MayAskId, SaveMayAsk, Tagged, TakeTag } from "./MayAsk.ts";
import { Thing } from "./Permission.ts";
import { ProjectId } from "./Project.ts";
import { Answer, Repeated, Request, RequestId } from "./Request.ts";
import { SessionNeeded } from "./Secret.ts";
import { ThreadId } from "./Thread.ts";

export class RequestRpcs extends RpcGroup.make(
  /** Those that wait for an answer, of all threads. */
  Rpc.make("open", { success: Schema.Array(Request) }),
  /** All of a thread and its subagents, with those that were answered. */
  Rpc.make("ofThread", { payload: { threadId: ThreadId }, success: Schema.Array(Request) }),
  /** The first answer counts. Files that go with it are named by their IDs, as with a message. */
  Rpc.make("answer", {
    payload: {
      requestId: RequestId,
      answer: Answer,
      level: Schema.optionalKey(LevelChoice),
      attachmentIds: Schema.optionalKey(Schema.Array(AttachmentId)),
      /** What the thread gets with it, which the answer only names. */
      credentials: Schema.optionalKey(Schema.Array(SentCredential)),
    },
    error: Schema.Union([NotFound, Rejected, SessionNeeded]),
  }),
  /** Takes back what was changed by a yes to it, unless it is something else by now. */
  Rpc.make("undo", {
    payload: { requestId: RequestId },
    error: Schema.Union([NotFound, Rejected, SessionNeeded]),
  }),
  /** The person is there, where they see it: its agent does not go on without them for now. */
  Rpc.make("hold", { payload: { requestId: RequestId } }),
  /** Credentials that were given before to agents who asked for the same. */
  Rpc.make("givenBefore", { payload: { requestId: RequestId }, success: Schema.Array(CredentialRef), error: NotFound }),
  /** What people said for longer than once, but for what is only for a turn. */
  Rpc.make("byHand", { success: Schema.Array(ByHand) }),
  Rpc.make("takeBack", { payload: { byHandId: ByHandId } }),
  /** What the person has allowed often enough by now to be asked, in this thread, whether it is always allowed in a project. */
  Rpc.make("offer", {
    payload: { threadId: ThreadId },
    success: Schema.NullOr(Schema.Struct({ projectId: ProjectId, ...Repeated.fields })),
    error: NotFound,
  }),
  /** Either way it is not asked there again. With `keep` it is among the rules of the project from then on. */
  Rpc.make("answerOffer", {
    payload: { projectId: ProjectId, thing: Thing, keep: Schema.Boolean },
    error: Schema.Union([NotFound, Rejected]),
  }),
  /** What others may ask agents for, by the word of the person. Only somebody who is signed in changes it. */
  Rpc.make("mayAsk", { success: Schema.Array(MayAsk) }),
  Rpc.make("letAsk", { payload: SaveMayAsk, error: Schema.Union([NotFound, Rejected, SessionNeeded]) }),
  Rpc.make("endMayAsk", { payload: { id: MayAskId }, error: SessionNeeded }),
  /** Which accounts have which tags. A tag is access, so only somebody who is signed in gives or takes one. */
  Rpc.make("tagged", { success: Schema.Array(Tagged) }),
  Rpc.make("giveTag", { payload: GiveTag, error: SessionNeeded }),
  Rpc.make("takeTag", { payload: TakeTag, error: SessionNeeded }),
).prefix("requests.") {}
