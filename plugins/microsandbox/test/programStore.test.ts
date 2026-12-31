import { programStoreTest } from "../src/server/ProgramStoreTest.ts";
import { programStoreContract } from "./programStoreContract.ts";

programStoreContract(programStoreTest(new Map()));
