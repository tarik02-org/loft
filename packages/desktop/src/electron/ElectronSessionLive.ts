import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { net, session } from "electron";

import { ElectronSession, NotForgotten } from "./ElectronSession.ts";
import { pinAfter, pinAt } from "./NodePins.ts";

/** What Electron takes for an answer about a certificate. */
const VALID = 0;
const AS_CHROMIUM_SAYS = -3;

const guard: ElectronSession["Service"]["guard"] = Effect.fnUntraced(function* (partition, isAllowed) {
  return yield* Effect.sync(() => {
    const own = session.fromPartition(partition);
    own.setPermissionCheckHandler((_contents, permission, asking, { isMainFrame }) =>
      isAllowed(permission, asking, isMainFrame),
    );
    own.setPermissionRequestHandler((_contents, permission, answer, { requestingUrl, isMainFrame }) => {
      answer(isAllowed(permission, requestingUrl, isMainFrame));
    });
  });
});

const serve: ElectronSession["Service"]["serve"] = Effect.fn("ElectronSession.serve")((partition, scheme, fileAt) =>
  Effect.sync(() => {
    session.fromPartition(partition).protocol.handle(scheme, ({ url }) =>
      fileAt(new URL(url).pathname).pipe(
        Effect.flatMap(
          Option.match({
            onNone: () => Effect.succeed(new Response(null, { status: 404 })),
            onSome: ({ href }) => Effect.promise(() => net.fetch(href)),
          }),
        ),
        Effect.runPromise,
      ),
    );
  }),
);

const trust: ElectronSession["Service"]["trust"] = Effect.fn("ElectronSession.trust")(
  (partition, { pin, from, to, onNext }) =>
    Effect.sync(() => {
      const own = session.fromPartition(partition);
      let known = pin;
      own.setCertificateVerifyProc(({ certificate }, answer) => {
        const met = pinAfter(known, certificate);
        answer(met === undefined ? AS_CHROMIUM_SAYS : VALID);
        if (met !== undefined && met !== known) {
          known = met;
          Effect.runFork(onNext(met));
        }
      });
      own.webRequest.onBeforeRequest({ urls: ["http://*/*"] }, ({ url }, answer) => {
        answer(new URL(url).origin === from ? { redirectURL: `${to}${url.slice(from.length)}` } : {});
      });
    }),
);

const forget = Effect.fn("ElectronSession.forget")((partition: string) =>
  Effect.suspend(() => {
    const own = session.fromPartition(partition);
    return Effect.forEach(
      [() => own.clearStorageData(), () => own.clearCache(), () => own.clearAuthCache()],
      (clear) => Effect.tryPromise({ try: clear, catch: (cause) => new NotForgotten({ partition, cause }) }),
      { concurrency: "unbounded", discard: true },
    );
  }),
);

const fetchIn: ElectronSession["Service"]["fetchIn"] = (partition) => (input, init) =>
  session.fromPartition(partition).fetch(input instanceof URL ? input.href : input, init);

export const ElectronSessionLive = Layer.succeed(
  ElectronSession,
  ElectronSession.of({ guard, serve, trust, pinAt, forget, fetchIn }),
);
