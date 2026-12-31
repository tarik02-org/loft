import * as BrowserKeyValueStore from "@effect/platform-browser/BrowserKeyValueStore";
import * as IndexedDb from "@effect/platform-browser/IndexedDb";
import * as Layer from "effect/Layer";

export const KEPT = "loft-kept";

/** What this browser keeps of the server. */
export const keptHere = Layer.provide(BrowserKeyValueStore.layerIndexedDb({ database: KEPT }), IndexedDb.layerWindow);
