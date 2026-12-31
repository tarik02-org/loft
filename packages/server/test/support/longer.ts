import type { Lasting, Longer } from "@loft/domain/ByHand";
import type { ProjectId } from "@loft/domain/Project";
import type { Answer, Ask, Request } from "@loft/domain/Request";
import * as Effect from "effect/Effect";

// What a person says for longer in a test, where Loft asks them.

const stepsOf = (ask: Ask) => (ask._tag === "Approval" ? (ask.asked?.steps ?? []) : []);
/** Of what is asked itself, unless another step is named: `-1` is the widest. */
export const longer = Effect.fnUntraced(function* (
  { ask }: Pick<Request, "ask">,
  {
    place = { _tag: "Thread" },
    lasting = { _tag: "Good" },
    step = 0,
  }: { readonly place?: Longer["place"]; readonly lasting?: Lasting; readonly step?: number } = {},
) {
  return { things: yield* Effect.fromNullishOr(stepsOf(ask).at(step)), place, lasting };
});
export const approved = (request: Pick<Request, "ask">, how?: Parameters<typeof longer>[1]) =>
  Effect.map(longer(request, how), (said): Answer => ({ _tag: "Approved", longer: said }));
export const forTurn = (request: Pick<Request, "ask">, step?: number) =>
  approved(request, { lasting: { _tag: "Turn" }, ...(step === undefined ? {} : { step }) });
export const inProject = (projectId: ProjectId): Longer["place"] => ({ _tag: "Project", projectId });
