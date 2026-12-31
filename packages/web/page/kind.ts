import { isKnownHere, kindOf, placeNow } from "../src/start/plan.ts";

// Says which of the outlines in the page is shown: `build/outlines.ts` draws them.

const { path, isPhone } = placeNow();
document.documentElement.dataset["page"] =
  `${isPhone ? "phone" : "wide"} ${isKnownHere() ? kindOf(path, isPhone) : "sign-in"}`;
