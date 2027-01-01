import { GoTo } from "@loft/plugin/client/GoTo";
import { Message } from "@loft/plugin/client/Message";
import { Tabs } from "@loft/plugin/client/Tabs";
import { makeRuntime, RuntimeContext } from "@loft/plugin/host/runtime";
import { Services } from "@loft/plugin/host/services";
import { Teller } from "@loft/plugin/host/Teller";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { ReactNode } from "react";

// For components that are drawn without the app around them.

const runtime = makeRuntime(Layer.empty);
const nothing = () => Effect.void;
/** They lead nowhere, and tell nobody. */
export const NOWHERE = {
  goTo: {
    thread: nothing,
    newThread: nothing,
    sendToThread: nothing,
    reference: nothing,
    project: nothing,
    settings: nothing,
    page: nothing,
  },
  message: { quote: nothing, mention: nothing, attach: nothing },
  tabs: {
    open: nothing,
    offer: nothing,
    toggle: nothing,
    close: nothing,
    replace: nothing,
    isActive: () => Effect.succeed(true),
  },
  teller: { done: nothing, failed: nothing, again: nothing },
} satisfies {
  readonly goTo: GoTo["Service"];
  readonly message: Message["Service"];
  readonly tabs: Tabs["Service"];
  readonly teller: Teller["Service"];
};
const SERVICES = Context.make(GoTo, NOWHERE.goTo).pipe(
  Context.add(Message, NOWHERE.message),
  Context.add(Tabs, NOWHERE.tabs),
  Context.add(Teller, NOWHERE.teller),
);

export const inApp = (children: ReactNode): ReactNode => (
  <RuntimeContext value={runtime}>
    <Services add={SERVICES}>{children}</Services>
  </RuntimeContext>
);
