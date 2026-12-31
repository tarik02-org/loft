import type { Request } from "@loft/domain/Request";

import type { Answering } from "#/answering/useAnswering.ts";
import { useLonger } from "#/answering/useLonger.ts";
import type { AskOf } from "#/requests/requests.ts";
import { asksInWords } from "#/settings/levelWords.ts";

/** Leave to do something, with all that a person can change of it first. */
export function useApproval(
  request: Request,
  { action, signUp, folders, letter, asked }: AskOf<"Approval">,
  answering: Pick<Answering, "draft" | "change" | "send">,
) {
  const { draft, send } = answering;
  const longer = useLonger(request, answering);
  const keptAs = signUp === undefined ? undefined : (draft.keptAs ?? signUp.keptAs);
  const chosen = folders === undefined ? undefined : (draft.folders ?? folders.folders.map(({ path }) => path));
  const written = letter === undefined ? null : (draft.letter ?? null);
  return {
    longer,
    /** Under which name a new login is kept. */
    keptAs,
    /** Where the agent begins, one for each folder that it asked for. */
    chosen,
    /** What the person makes of a letter, while they are at that. */
    written,
    allow: () => {
      const said = longer?.take();
      send({
        _tag: "Approved",
        ...(said === undefined ? {} : { longer: said }),
        ...(keptAs === undefined ? {} : { keptAs }),
        ...(chosen === undefined ? {} : { folders: chosen }),
        ...(written === null || written === action.detail ? {} : { letter: written }),
      });
    },
    /** Who has it asked. */
    why: asked === undefined ? undefined : (asked.unsure ?? asksInWords(asked.by, asked.lines, longer === undefined)),
  };
}

/** Leave to have something that the agent has made run as a part of Loft. */
export function useInstall(
  request: Request,
  { asked }: AskOf<"Install">,
  answering: Pick<Answering, "draft" | "change" | "send">,
) {
  const longer = useLonger(request, answering);
  return {
    longer,
    allow: () => {
      const said = longer?.take();
      answering.send({ _tag: "Approved", ...(said === undefined ? {} : { longer: said }) });
    },
    why: asksInWords(asked.by, asked.lines, longer === undefined),
  };
}
