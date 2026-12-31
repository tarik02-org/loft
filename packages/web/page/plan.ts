import { keptPlans, layPlan, placeNow, planFor } from "../src/start/plan.ts";

// Draws the page as this person had it last, before anything of the app is there: `src/start/keepPlan.ts` has kept it.

layPlan(planFor(keptPlans(), placeNow()));
