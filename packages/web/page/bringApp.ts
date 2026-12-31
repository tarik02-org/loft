import { bringApp } from "../src/start/bringApp.ts";
import { isKnownHere } from "../src/start/plan.ts";

// Has the app on its way before any script has come, where somebody is signed in. The page knows that by itself: a link
// from another site brings no cookie along, by which the server could.

if (isKnownHere()) {
  bringApp();
}
