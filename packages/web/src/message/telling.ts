import type { Telling } from "@loft/client/message/telling";
import { showFailure, showProblem, showToast } from "@loft/ui/toasts";

export const TOASTS: Telling = {
  done: (says, action) => {
    showToast({ says, ...(action === undefined ? {} : { action }) });
  },
  failed: (what, why) => {
    showFailure(what, why);
  },
  problem: (says) => {
    showProblem(says);
  },
};
