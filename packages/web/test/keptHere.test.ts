import { keepingContract } from "@loft/client/testing/keepingContract";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";

import { keptHere } from "../src/connection/keptHere.ts";

// A browser has these.
Object.assign(globalThis, { window: { indexedDB: new IDBFactory(), IDBKeyRange } });

keepingContract(keptHere);
