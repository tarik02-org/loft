import { placeInWords } from "@loft/client/requests/requests";
import type { Answering } from "@loft/client/answering/useAnswering";
import type { ChangeAsk } from "@loft/domain/Request";
import { Select } from "@loft/ui/select";

const FIELD = "place";

/** Where what an agent has proposed is to count: where the agent would have it, or as the person chose. */
export const placePicked = ({ places }: ChangeAsk, { draft }: Pick<Answering, "draft">) =>
  places[Number(draft.entered[FIELD] ?? 0)] ?? places[0];

export function PlacePicked({ ask, state }: { readonly ask: ChangeAsk; readonly state: Answering }) {
  const { places } = ask;
  const picked = placePicked(ask, state);
  return places.length === 1 ? (
    placeInWords(picked)
  ) : (
    <Select
      aria-label="Where it counts"
      className="max-w-full"
      options={places.map((place, index) => [String(index), placeInWords(place)] as const)}
      value={String(places.indexOf(picked))}
      onChange={(index) => {
        state.change({ entered: { ...state.draft.entered, [FIELD]: index } });
      }}
    />
  );
}
