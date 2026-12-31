import * as BrowserKeyValueStore from "@effect/platform-browser/BrowserKeyValueStore";
import * as IndexedDb from "@effect/platform-browser/IndexedDb";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

export const KEPT = "loft-kept";

/** What this browser keeps of the server. */
export const keptHere = Layer.provide(BrowserKeyValueStore.layerIndexedDb({ database: KEPT }), IndexedDb.layerWindow);

/** The one before it may have threads that nobody would take away any more, also not as somebody signs out. */
export const forgetFormer = Effect.sync(() => {
  indexedDB.deleteDatabase("loft");
}).pipe(Effect.ignoreCause);
