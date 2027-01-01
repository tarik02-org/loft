import type { PluginId, PluginInfo } from "@loft/domain/Plugin";
import type { Plugin } from "@loft/plugin/Plugin";
import type { Runner } from "@loft/plugin/host/shown";
import { isPlugin } from "@loft/plugin/host/isPlugin";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { sources } from "virtual:plugin-sources";

import { keepPage } from "#/connection/worker.ts";

// The halves of plugins in the app: modules of their own, which take what they share with it by the import map of the page.

class NotLoaded extends Schema.TaggedError<NotLoaded>()("NotLoaded", { cause: Schema.Defect() }) {}

/** The addresses in the page under this name, by the IDs of their plugins. */
const linked = (page: Document, name: string): ReadonlyMap<string, string> =>
  new Map(
    [...page.querySelectorAll(`link[${name}]`)].map(
      (link) => [link.getAttribute(name) ?? "", link.getAttribute("href") ?? ""] as const,
    ),
  );

const pluginOf = (made: unknown): Plugin => {
  const plugin = Predicate.hasProperty(made, "default") ? made.default : undefined;
  if (!isPlugin(plugin)) {
    throw new Error("It has no whole plugin as its default export");
  }
  return plugin;
};

/**
 * Puts what all of them have as classes after the app's own styles. It has those of the app too, as the order of classes
 * is what decides between them. Without it they are shown all the same. The page comes with those of the plugins that
 * run then: `http/halves.ts` of the server.
 */
const dress = (halves: ReadonlyArray<string>) =>
  Effect.callback<void>((resume) => {
    const before = document.querySelector<HTMLLinkElement>("link[data-plugins]");
    const all = halves.toSorted().join(",");
    if (before?.dataset["plugins"] === all) {
      resume(Effect.void);
      return;
    }
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = UrlPath.make`/api/plugins/styles.css?of=${all.replaceAll("/assets/", "")}`;
    link.dataset["plugins"] = all;
    link.addEventListener("load", () => {
      before?.remove();
      resume(Effect.void);
    });
    link.addEventListener("error", () => {
      link.remove();
      resume(Effect.void);
    });
    document.head.append(link);
  });

/**
 * Has the halves of plugins that run. **The page says which half**: it has the addresses of Loft's own, and of those that
 * ran in the place of one, or beside them, as the server handed it out. What this device knows from the last time says
 * only which plugins ran, so that none begins as what it was before. Once the server has said which there are, that holds.
 */
const halvesOf = (page: Document) => {
  /** The page was made with these, and goes on with them when the server is newer. */
  const own = linked(page, "data-plugin");
  const inPlace = linked(page, "data-in-place");
  return ({ id, app, version }: PluginInfo, isSaid: boolean) => {
    // One without a half may be in the place of Loft's own, and then that has none either.
    const said = version === undefined ? undefined : (app ?? null);
    const other = isSaid || said === null ? said : inPlace.get(id);
    if (other === null) {
      return undefined;
    }
    const at = other ?? own.get(id);
    if (at !== undefined) {
      return { at, isOwn: other === undefined, load: (): Promise<unknown> => import(/* @vite-ignore */ at) };
    }
    // As it is in a checkout, where there is no build of the page.
    const load = version === undefined ? sources[id] : undefined;
    return load && { at: "sources", isOwn: true, load };
  };
};

/** Has those installed that run in the server, each as it is there now. One that cannot be loaded keeps no other out. */
export const makeBuiltApart = (runner: Runner) => {
  const halfOf = halvesOf(document);
  let kept = [...linked(document, "data-in-place").values()].toSorted().join(",");
  /** The last address tried, even if the module failed to load. */
  const tried = new Map<PluginId, string>();
  return Effect.fnUntraced(function* (infos: ReadonlyArray<PluginInfo>, isSaid: boolean) {
    const halves = infos.flatMap((info) => {
      const half = halfOf(info, isSaid);
      return half === undefined ? [] : [{ ...half, info }];
    });
    const others = halves.filter(({ info, at }) => info.state._tag === "Running" && tried.get(info.id) !== at);
    const apart = halves.flatMap(({ info, at, isOwn }) => (isOwn || info.state._tag !== "Running" ? [] : [at]));
    // Both are fetched at once, but nothing is shown before its styles are there.
    const dressing = yield* Effect.forkChild(
      // The page came with those of the halves that it names.
      isSaid && others.some(({ isOwn }) => !isOwn) ? dress(apart) : Effect.void,
    );
    const loaded = yield* Effect.forEach(
      others,
      ({ info: { id }, load }) =>
        Effect.tryPromise({ try: () => load().then(pluginOf), catch: (cause) => new NotLoaded({ cause }) }).pipe(
          Effect.catchTag("NotLoaded", ({ cause }) =>
            Effect.as(
              Effect.logError("The half of a plugin in the app was not loaded", { plugin: id }, cause),
              undefined,
            ),
          ),
        ),
      { concurrency: "unbounded" },
    );
    yield* Fiber.join(dressing);
    // In the order that the server has them in, whichever came first.
    for (const [nth, { info, at }] of others.entries()) {
      const plugin = loaded[nth];
      yield* plugin === undefined
        ? runner.remove(info.id, "Couldn't load the plugin. Reload the page to try again.")
        : runner.install(plugin);
      // Another try would come to the same: the page is loaded again for that.
      tried.set(info.id, at);
    }
    for (const id of tried.keys()) {
      if (!halves.some(({ info }) => info.id === id)) {
        tried.delete(id);
        yield* runner.remove(id);
      }
    }
    const now = apart.toSorted().join(",");
    if (isSaid && now !== kept) {
      kept = now;
      // Without a connection it is the page that says which half.
      yield* Effect.forkDetach(keepPage);
    }
  });
};
