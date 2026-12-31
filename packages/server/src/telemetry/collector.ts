import type { Signal, SignalState } from "@loft/domain/Diagnostics";
import * as ErrorText from "@loft/utils/ErrorText";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Logger from "effect/Logger";
import * as Redacted from "effect/Redacted";
import * as References from "effect/References";
import * as Stream from "effect/Stream";

import type { Target } from "./otlpConfig.ts";

/** An answer says little, so one that goes on is not read to its end. */
const MOST_ANSWERED = 64 * 1024;
/** A collector that comes and goes must not fill the log. */
const SAID_AGAIN = Duration.toMillis(Duration.minutes(10));

const wholeOf = (response: HttpClientResponse.HttpClientResponse) =>
  response.stream.pipe(
    Stream.limitBytes<HttpClientError.HttpClientError, never>(MOST_ANSWERED, () => Stream.empty),
    Stream.mkUint8Array,
  );

/** A `Response` of some statuses takes none. */
const noBody = () => null;

/** What is known of one signal, beside what everybody sees of it. */
interface Known {
  readonly state: SignalState;
  /** When it was last said that it does not arrive. */
  readonly saidAt: number;
  /** Whether that was the last thing that was said of it. */
  readonly isMissed: boolean;
}

/**
 * What the exporters send with, and what is known of how that goes. Each request has an end, with its whole answer: one
 * that hangs would keep the exporter from trying again once the collector is well.
 */
export const makeCollector = Effect.fn("makeCollector")(function* (options: {
  readonly targets: ReadonlyArray<Target>;
  /** Called when the state is not what it was. */
  readonly changed: () => void;
}) {
  const client = yield* HttpClient.HttpClient;
  // The exporters, which all this runs in, have none.
  const loggers = yield* Logger.CurrentLoggers;
  const aloud = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(Logger.CurrentLoggers, loggers),
      Effect.provideService(References.CurrentLogAnnotations, {}),
    );
  const over = yield* Deferred.make<void>();
  const signals = new Map<Signal, Known>(
    options.targets.map(({ signal, shown }) => [
      signal,
      { state: { signal, to: shown, sentAt: null, problem: null, dropped: 0 }, saidAt: -Infinity, isMissed: false },
    ]),
  );
  const update = (known: Known) => {
    signals.set(known.state.signal, known);
    options.changed();
  };

  const failed = Effect.fnUntraced(function* (signal: Signal, problem: string) {
    const known = signals.get(signal);
    if (known === undefined) {
      return;
    }
    const now = yield* Clock.currentTimeMillis;
    const state = { ...known.state, problem };
    if (known.state.problem !== null || now - known.saidAt < SAID_AGAIN) {
      update({ ...known, state });
      return;
    }
    update({ state, saidAt: now, isMissed: true });
    yield* Effect.logWarning("The collector does not take telemetry", { signal, reason: problem });
  }, aloud);

  const worked = Effect.fnUntraced(function* (signal: Signal) {
    const known = signals.get(signal);
    if (known === undefined) {
      return;
    }
    const sentAt = yield* Clock.currentTimeMillis;
    update({ ...known, state: { ...known.state, sentAt, problem: null }, isMissed: false });
    if (known.isMissed) {
      yield* Effect.logInfo("The collector takes telemetry again", { signal });
    }
  }, aloud);

  return {
    states: (): ReadonlyArray<SignalState> => Array.from(signals.values(), ({ state }) => state),
    drop: (signal: Signal, count: number) => {
      const known = signals.get(signal);
      if (known !== undefined) {
        update({ ...known, state: { ...known.state, dropped: known.state.dropped + count } });
      }
    },
    /** From then on nothing is sent any more, and nobody waits for what is on its way. */
    leave: Deferred.succeed(over, undefined),
    clientOf: ({ signal, timeout }: Target): HttpClient.HttpClient =>
      HttpClient.transform(client, (answer, request) => {
        const lost = (description: string, cause?: unknown) =>
          new HttpClientError.HttpClientError({
            reason: new HttpClientError.TransportError({ request, description, cause }),
          });
        return Effect.gen(function* () {
          const response = yield* answer;
          const body = yield* wholeOf(response);
          const { status, headers } = response;
          yield* HttpClientResponse.matchStatus(response, {
            "2xx": () => worked(signal),
            orElse: () => failed(signal, `HTTP ${status}`),
          });
          const kept = HttpClientResponse.matchStatus(response, {
            204: noBody,
            205: noBody,
            304: noBody,
            orElse: () => body,
          });
          return HttpClientResponse.fromWeb(request, new Response(kept, { status, headers: { ...headers } }));
        }).pipe(
          Effect.timeoutOrElse({ duration: timeout, orElse: () => Effect.fail(lost("no answer in time")) }),
          Effect.tapError((error) =>
            failed(
              signal,
              error.reason._tag === "TransportError" && error.reason.description === "no answer in time"
                ? "No answer in time"
                : `Not reached: ${ErrorText.of(ErrorText.causesOf(error).at(-1))}`,
            ),
          ),
          // Not a failure, after which the exporters would try again: those of metrics send once more as they end.
          Effect.raceFirst(Effect.andThen(Deferred.await(over), Effect.interrupt)),
        );
      }),
    headersOf: ({ headers }: Target) => Redacted.value(headers),
  };
});
export type Collector = Effect.Success<ReturnType<typeof makeCollector>>;
