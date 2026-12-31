import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";

/** What is done with a service of another plugin, for as long as that is there. */
export type Follower<Service> = (service: Service) => Effect.Effect<void, never, Scope.Scope>;

/** What other plugins give, for one that does without as well. */
export class Others extends Context.Service<
  Others,
  {
    /**
     * Does something each time that a plugin gives this, now or later, in a scope that ends before the service does. One
     * that breaks is logged, and is not there until the next time.
     */
    readonly follow: <Id, Service>(
      tag: Context.Key<Id, Service>,
      follower: Follower<Service>,
    ) => Effect.Effect<void, never, Scope.Scope>;
  }
>()("@loft/plugin/Others") {}

/**
 * A part of a plugin that is there while another plugin gives a service: it is built when that comes, is gone before it
 * goes, and is built anew with a new one. The rest of the plugin runs on. What it cannot do without at all, a plugin
 * says with `uses` instead.
 */
export const whileThere = <Id, Service, Needs>(
  tag: Context.Key<Id, Service>,
  part: Layer.Layer<never, never, Needs>,
): Layer.Layer<never, never, Exclude<Needs, Id> | Others> =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const around = yield* Effect.context<Exclude<Needs, Id>>();
      yield* (yield* Others).follow(
        tag,
        Effect.fnUntraced(function* (service) {
          // By name: the scope of the whole plugin is among what is around, and the part would never end by itself.
          const scope = yield* Effect.scope;
          const all = Context.add(around, tag, service);
          // SAFETY: that is all it needs, but for the compiler `Exclude<Needs, Id> | Id` is not `Needs`.
          yield* Effect.provideContext(Layer.buildWithScope(part, scope), all as Context.Context<Needs>);
        }),
      );
    }),
  );

/** The other way round: a part that is there only while no plugin gives a service, which would do the same better. */
export const whileMissing = <Id, Service, Needs>(
  tag: Context.Key<Id, Service>,
  part: Layer.Layer<never, never, Needs>,
): Layer.Layer<never, never, Needs | Others> =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const around = yield* Effect.context<Needs>();
      const own = yield* Effect.scope;
      const now: { isGiven: boolean; built?: Scope.Closeable } = { isGiven: false };
      const begin = Effect.gen(function* () {
        // The other one may go together with this plugin.
        if (own.state._tag !== "Closed") {
          const scope = yield* Scope.fork(own);
          now.built = scope;
          yield* Effect.provideContext(Layer.buildWithScope(part, scope), around);
        }
      });
      const end = Effect.suspend(() => (now.built === undefined ? Effect.void : Scope.close(now.built, Exit.void)));
      yield* (yield* Others).follow(tag, () =>
        Effect.acquireRelease(
          Effect.suspend(() => {
            now.isGiven = true;
            return end;
          }),
          () =>
            Effect.suspend(() => {
              now.isGiven = false;
              return begin;
            }),
        ),
      );
      yield* now.isGiven ? Effect.void : begin;
    }),
  );
