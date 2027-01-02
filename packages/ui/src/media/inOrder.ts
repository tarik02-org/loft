import type { Media } from "#/media/Media.tsx";

/** One thing may be there twice, as where a text speaks of it too: it counts where it is first. */
const onlyOnce = (all: ReadonlyArray<Media>): ReadonlyArray<Media> => [
  ...new Map(all.map((one) => [one.id, one])).values(),
];

/**
 * All that there is, with what is drawn on the page and not among it, such as a picture within a text: that stands after
 * what is drawn before it.
 */
export function withDrawn(all: ReadonlyArray<Media>, drawn: ReadonlyArray<Media>): ReadonlyArray<Media> {
  const together = [...onlyOnce(all)];
  const placeOf = ({ id }: Media) => together.findIndex((one) => one.id === id);
  const shown = onlyOnce(drawn);
  const first = shown.map(placeOf).find((place) => place >= 0);

  let next = first ?? together.length;
  for (const one of shown) {
    const place = placeOf(one);
    if (place < 0) {
      together.splice(next, 0, one);
      next += 1;
    } else {
      next = place + 1;
    }
  }
  return together;
}
