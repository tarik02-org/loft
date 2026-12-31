import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

import type { Ask, News } from "../contract.ts";
import type { Sender } from "../hearing.ts";

/**
 * What pages say to the shell. Any page can send anything: what cannot be read by the contract gets no further than
 * here, and who hears the rest has to look at the sender.
 */
export class ElectronIpc extends Context.Service<
  ElectronIpc,
  {
    readonly hear: <Message>(
      news: Pick<News<Message>, "name" | "decode">,
      handle: (message: Message, sender: Sender) => Effect.Effect<void>,
    ) => Effect.Effect<void, never, Scope.Scope>;
    /** A failure is told to the page only as one. */
    readonly answer: <Input, Answer, E>(
      ask: Pick<Ask<Input, Answer>, "name" | "decodeInput" | "encodeAnswer">,
      handle: (input: Input, sender: Sender) => Effect.Effect<Answer, E>,
    ) => Effect.Effect<void, never, Scope.Scope>;
  }
>()("@loft/desktop/electron/ElectronIpc") {}
