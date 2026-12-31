import { profileStoreTest } from "../src/profiles/ProfileStoreTest.ts";
import { profileStoreContract } from "./support/contracts/profileStore.ts";

profileStoreContract(profileStoreTest());
