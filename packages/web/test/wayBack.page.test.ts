import { PHONE, sizePage } from "./page.ts";

import { expect, it } from "vite-plus/test";

import { followWayBack, makeHistory, stepsBack } from "../src/components/phone/wayBack.ts";

it("knows no way back from a page that was opened by its address, whatever was open over it", () => {
  sizePage(PHONE);
  window.history.replaceState(null, "", "/skills/charts");
  const history = makeHistory();
  const unfollow = followWayBack(history);
  history.push("/skills/charts", { isAgain: true });
  expect(stepsBack()).toBeUndefined();
  history.push("/skills/knots");
  expect(stepsBack()).toBe(-1);
  unfollow();
});
