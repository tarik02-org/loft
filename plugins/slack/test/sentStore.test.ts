import { sentStoreTest } from "../src/server/SentStoreTest.ts";
import { sentStoreContract } from "./sentStoreContract.ts";

sentStoreContract(sentStoreTest(new Map()));
