import { NotFound, Rejected } from "@loft/domain/error";
import * as Skill from "@loft/domain/Skill";
import * as Cache from "effect/Cache";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as SecureRandom from "effect/crypto/SecureRandom";

import type * as Folders from "./folders.ts";

/** What was found is in memory only: a person looks at it and decides, and can always look again. */
const OFFERS_KEPT = 4;
const OFFER_LASTS = Duration.hours(1);

interface Offer {
  /** Where it is from; nowhere for an archive. */
  readonly place: Skill.SkillPlace | undefined;
  readonly skills: ReadonlyArray<Folders.Found>;
}

export const fileOf = ({ path, size, isExecutable, digest }: Skill.SkillFile): Skill.SkillFile => ({
  path,
  size,
  isExecutable,
  digest,
});

/** Without what is in its files. */
const shownOf = ({ files, ...found }: Folders.Found): Skill.FoundSkill => ({ ...found, files: files.map(fileOf) });

/** Skills that somebody was shown, for as long as they may want to import them. */
export const makeSkillOffers = Effect.fn("makeSkillOffers")(function* () {
  const random = yield* SecureRandom.SecureRandom;
  const offers = yield* Cache.makeWith<Skill.OfferId, Offer, NotFound>(
    (id) => Effect.fail(new NotFound({ entity: "Skill", id })),
    { capacity: OFFERS_KEPT, timeToLive: (exit) => (Exit.isSuccess(exit) ? OFFER_LASTS : Duration.zero) },
  );
  return {
    make: Effect.fnUntraced(function* (offer: Offer) {
      if (offer.skills.length === 0) {
        return yield* new Rejected({
          reason: { _tag: "Invalid" },
          detail: `No skills found: no folder has a ${Skill.MANIFEST}`,
        });
      }
      const id = Skill.OfferId.make(yield* random.uuidV4());
      yield* Cache.set(offers, id, offer);
      return { id, skills: offer.skills.map(shownOf) };
    }),
    /** What somebody was shown, who now decides by it. */
    shown: (id: Skill.OfferId) =>
      Effect.catchTag(Cache.get(offers, id), "NotFound", () =>
        Effect.fail(new Rejected({ reason: { _tag: "Invalid" }, detail: "This list has expired. Check again." })),
      ),
    /** What is in a file of one, if that is still there. */
    content: (id: Skill.OfferId, digest: string) =>
      Effect.map(
        Cache.getSuccess(offers, id),
        (offer) =>
          Option.getOrUndefined(offer)
            ?.skills.flatMap(({ files }) => files)
            .find((file) => file.digest === digest)?.bytes,
      ),
  };
});
export type SkillOffers = Effect.Success<ReturnType<typeof makeSkillOffers>>;
