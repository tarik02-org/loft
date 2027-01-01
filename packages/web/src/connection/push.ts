import { TRIAL } from "@loft/domain/Notification";
import { isOfPhoneByApple } from "@loft/ui/screenKeyboard";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Base64Url from "effect/encoding/Base64Url";

import { loft } from "@loft/client/connection/rpc";
import { host } from "#/host/here.ts";
import { log } from "@loft/client/telemetry/log";
import type { Said } from "../../worker/shell.ts";

// Notifications of this browser, which its service worker shows: `docs/internals/services.md`.

/** Why this browser is not told, in words for the person. */
class PushRefused extends Schema.TaggedError<PushRefused>()("PushRefused", {
  message: Schema.String,
}) {}

/**
 * - `none`: this browser has no notifications, or not for this address.
 * - `homeScreen`: only once Loft is on the home screen, as on an iPhone.
 * - `blocked`: somebody said no, which a page cannot ask about again.
 * - `app`: the page is in the desktop app, which shows them itself.
 * - `oldApp`: in one that does not.
 */
export type PushHere =
  | { readonly may: "yes" | "app"; readonly isOn: boolean }
  | { readonly may: "none" | "homeScreen" | "blocked" | "oldApp"; readonly isOn: false };

/** Asks the browser something, which may refuse for reasons of its own. */
const inBrowser = <A>(ask: () => Promise<A>): Effect.Effect<A, PushRefused> =>
  Effect.tryPromise({
    try: ask,
    catch: (error) => {
      log.info("The browser did not say how it is with notifications", { error });
      return new PushRefused({ message: "This browser didn't respond about notifications" });
    },
  });

const hasPush = (): boolean => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

const registered = inBrowser(() => navigator.serviceWorker.getRegistration());
const subscribedIn = (registration: ServiceWorkerRegistration) =>
  inBrowser(() => registration.pushManager.getSubscription());

/** What this browser allows now. */
export const takesPush: Effect.Effect<PushHere, PushRefused> = Effect.gen(function* () {
  if (!host.needsWorker) {
    return host.notifier === undefined ? { may: "oldApp", isOn: false } : { may: "app", isOn: host.notifier.isOn() };
  }
  if (!hasPush()) {
    return { may: window.isSecureContext && isOfPhoneByApple() ? "homeScreen" : "none", isOn: false };
  }
  if (Notification.permission === "denied") {
    return { may: "blocked", isOn: false };
  }
  const registration = yield* registered;
  return registration === undefined
    ? { may: "none", isOn: false }
    : { may: "yes", isOn: (yield* subscribedIn(registration)) !== null };
});

/** A worker of a version before this has no answer, and shows nothing. */
const ANSWERS_WITHIN = Duration.seconds(2);
const knowsPush = ({ active }: ServiceWorkerRegistration): Effect.Effect<boolean> =>
  Effect.callback<boolean>((resume) => {
    const { port1, port2 } = new MessageChannel();
    port1.addEventListener("message", () => {
      resume(Effect.succeed(true));
    });
    port1.start();
    active?.postMessage("push?" satisfies Said, [port2]);
    return Effect.sync(() => {
      port1.close();
    });
  }).pipe(Effect.timeoutOption(ANSWERS_WITHIN), Effect.map(Option.isSome));

const encoded = (bytes: ArrayBuffer | null): string => (bytes === null ? "" : Base64Url.encode(new Uint8Array(bytes)));

const subscribe = (registration: ServiceWorkerRegistration, key: string) =>
  Effect.tryPromise({
    // It is to show each of them: browsers let nobody send without that.
    try: () => registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }),
    catch: (error) => {
      log.info("The browser did not subscribe to its push service", { error });
      return new PushRefused({ message: "Couldn't reach this browser's push service" });
    },
  });

const tell = (subscription: PushSubscription, isNew: boolean) =>
  loft["notifications.add"]({
    address: {
      endpoint: subscription.endpoint,
      p256dh: encoded(subscription.getKey("p256dh")),
      auth: encoded(subscription.getKey("auth")),
    },
    userAgent: navigator.userAgent,
    origin: window.location.origin,
    isNew,
  });

const unsubscribe = (subscription: PushSubscription) => inBrowser(() => subscription.unsubscribe());

/** It is tied to the key that it was made with. */
const isFor = ({ options }: PushSubscription, key: string): boolean => encoded(options.applicationServerKey) === key;

/** Has this browser notify, after the person was asked by it. */
export const addThisBrowser = Effect.fnUntraced(function* (key: string) {
  // First of all, as browsers ask only right after a press.
  const said = yield* inBrowser(() => Notification.requestPermission());
  if (said !== "granted") {
    return yield* new PushRefused({ message: "The browser blocks notifications from Loft" });
  }
  const registration = yield* inBrowser(() => navigator.serviceWorker.ready);
  if (!(yield* knowsPush(registration))) {
    return yield* new PushRefused({
      message: "This browser still runs an older version of Loft. Close all Loft windows, then open it again.",
    });
  }
  const before = yield* subscribedIn(registration);
  if (before !== null && !isFor(before, key)) {
    yield* unsubscribe(before);
  }
  return yield* tell(yield* subscribe(registration, key), true);
});

/** Has it notify no more. */
export const removeThisBrowser: Effect.Effect<void, PushRefused> = Effect.gen(function* () {
  const registration = hasPush() ? yield* registered : undefined;
  const subscription = registration === undefined ? null : yield* subscribedIn(registration);
  if (subscription !== null) {
    yield* unsubscribe(subscription);
  }
});

/**
 * Says to the server that this browser is still there: somebody may have signed in anew. One that was removed elsewhere
 * stops here, and one whose server has another key by now begins again.
 */
export const keepPush = Effect.gen(function* () {
  const registration =
    host.needsWorker && hasPush() && Notification.permission === "granted" ? yield* registered : undefined;
  const subscription = registration === undefined ? null : yield* subscribedIn(registration);
  if (registration === undefined || subscription === null) {
    return;
  }
  const key = yield* loft["notifications.key"]();
  if (!isFor(subscription, key)) {
    yield* unsubscribe(subscription);
    yield* tell(yield* subscribe(registration, key), true);
  } else if (!(yield* tell(subscription, false))) {
    yield* unsubscribe(subscription);
  }
}).pipe(
  Effect.catchTag(["PushRefused", "RpcClientError", "Rejected"], (error) =>
    Effect.sync(() => {
      log.info("It is not certain that this browser is notified", { error });
    }),
  ),
);

/** Takes away what is shown and does not hold any more: `tags` do. */
export const closeOthers = Effect.fnUntraced(
  function* (tags: ReadonlySet<string>) {
    const registration = hasPush() ? yield* registered : undefined;
    if (registration === undefined) {
      return;
    }
    const shown = yield* inBrowser(() => registration.getNotifications());
    for (const notification of shown.filter(({ tag }) => tag !== TRIAL && !tags.has(tag))) {
      notification.close();
    }
    // It was said in the log. What stays is over, and goes with the next that comes.
  },
  (effect) => Effect.ignore(effect),
);
