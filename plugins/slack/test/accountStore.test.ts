import { accountStoreTest } from "../src/server/AccountStoreTest.ts";
import { accountStoreContract } from "./accountStoreContract.ts";

accountStoreContract(accountStoreTest(new Map()));
