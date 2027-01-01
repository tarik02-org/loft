import { buildOf, digestOf, pinnedTo, repositoryOf, tagOf } from "@loft/domain/Image";
import type { SaveTemplate, Template } from "@loft/domain/Template";
import { TEMPLATES } from "@loft/domain/Updatable";
import { USUAL_MODE } from "@loft/domain/Update";
import { Zones } from "@loft/domain/Zones";
import { Rejected } from "@loft/domain/error";
import { UpdateFailed } from "@loft/plugin/server/Updatables";
import type { UpdatableThing } from "@loft/plugin/server/Updatables";
import { keepLooking } from "@loft/utils/keepLooking";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { Catalog } from "../catalog/Catalog.ts";
import { Changes } from "../changes/Changes.ts";
import { NoRedirects } from "../site/askOnce.ts";
import { makeImageLogins } from "./imageLogins.ts";
import { makeImageRegistry } from "./imageRegistry.ts";
import { MachineTemplates } from "./MachineTemplates.ts";
import { TemplateImages } from "./TemplateImages.ts";

/** Registries count who asks. */
const LOOKS = Duration.hours(6);
const LOOKS_AGAIN = Duration.hours(1);

type Followed = Pick<Template, "image" | "login" | "zones"> & { readonly follows: string };
type Follower = Template & Followed;
const isFollower = (template: Template): template is Follower => template.follows !== undefined;

const imagesOf = (all: ReadonlyArray<Follower> = []) => all.map(({ image }) => image);

const encodeQuestion = Schema.encodeSync(
  Schema.fromJsonString(Schema.Tuple([Schema.String, Schema.String, Schema.NullOr(Schema.String), Zones])),
);
/** Those for whom this is the same need only one answer. */
const questionOf = ({ image, follows, login, zones }: Followed) =>
  encodeQuestion([repositoryOf(image), follows, login ?? null, zones]);

/** What a newer one is called. A tag may have moved to it from the one before. */
const newerName = (image: string, before: string) => {
  const [name, digest] = [buildOf(image), digestOf(image)];
  return name === buildOf(before) && digest !== undefined ? buildOf(pinnedTo(image, digest)) : name;
};

interface Answer {
  /** Its place among all questions: one that was asked for earlier may come later. */
  readonly asked: number;
  /** What the tag stood for when its registry last said it. */
  readonly image?: string;
  /** What templates had before that was asked for. Of any other image nobody knows whether it is older. */
  readonly newerThan?: ReadonlyArray<string>;
  /** Why it did not say it now. */
  readonly why?: string;
}

export const makeTemplateImages = Effect.fn("makeTemplateImages")(function* () {
  const templates = yield* MachineTemplates;
  const catalog = yield* Catalog;
  const { tell } = yield* Changes;
  const accessTo = yield* makeImageLogins();
  const newest = yield* makeImageRegistry();
  const answers = new Map<string, Answer>();
  let questions = 0;

  /** `there` is what followers of the same tag had before this. */
  const askFor = Effect.fnUntraced(function* (
    { name, zones, ...spec }: SaveTemplate,
    tag: string,
    there: ReadonlyArray<string>,
  ) {
    const question = questionOf({ ...spec, zones, follows: tag });
    const asked = (questions += 1);
    const keep = (answer: (before: Answer | undefined) => Omit<Answer, "asked">) => {
      const before = answers.get(question);
      if (before === undefined || before.asked < asked) {
        answers.set(question, { ...answer(before), asked });
      }
    };
    return yield* Effect.gen(function* () {
      const { digest, named } = yield* newest(spec.image, tag, yield* accessTo({ name, zones, spec }));
      const known = there.concat(answers.get(question)?.image ?? []);
      const image = known.find((one) => digestOf(one) === digest) ?? (yield* named);
      keep(() => ({ image, newerThan: there }));
      return image;
    }).pipe(
      Effect.tapErrorTag("ProviderError", ({ detail: why }) =>
        Effect.sync(() => {
          keep((before) => ({ ...before, why }));
        }),
      ),
    );
  });
  const followers = Effect.map(templates.list, (all) => Map.groupBy(all.filter(isFollower), questionOf));

  const pinned = Effect.fn("TemplateImages.pinned")(function* (
    { followsTag, ...input }: SaveTemplate,
    before?: Template,
  ) {
    if (followsTag !== true) {
      return input;
    }
    const tag = tagOf(input.image);
    // It gets a newer one only as an update.
    const isKept = before?.follows === tag && repositoryOf(before.image) === repositoryOf(input.image);
    if (isKept) {
      return { ...input, image: before.image, follows: tag };
    }
    const there = imagesOf((yield* followers).get(questionOf({ ...input, follows: tag })));
    const image = yield* Effect.catchTag(askFor(input, tag, there), "ProviderError", ({ reason, detail }) =>
      Effect.fail(new Rejected({ reason: { _tag: reason === "Unavailable" ? reason : "Invalid" }, detail })),
    );
    return { ...input, image, follows: tag };
  });

  const check = Effect.gen(function* () {
    const before = questions;
    const all = yield* followers;
    yield* Effect.forEach(
      all.values(),
      (same) =>
        // Why it is not known is in its answer.
        Effect.forEach(same.slice(0, 1), (one) => Effect.ignore(askFor(one, one.follows, imagesOf(same)))),
      { concurrency: 4, discard: true },
    );
    for (const [question, { asked }] of answers) {
      // One that is just being saved is not among the templates yet.
      if (!all.has(question) && asked <= before) {
        answers.delete(question);
      }
    }
    yield* tell("updates");
  });

  yield* keepLooking({
    round: Effect.gen(function* () {
      const { updates } = yield* catalog.settings;
      if ((updates?.kinds?.[TEMPLATES] ?? USUAL_MODE) === "off") {
        return LOOKS_AGAIN;
      }
      yield* check;
      return [...answers.values()].some(({ why }) => why !== undefined) ? LOOKS_AGAIN : LOOKS;
    }),
    news: Effect.never,
    broken: "Nobody asked for newer images of templates",
    afterBroken: LOOKS_AGAIN,
  }).pipe(Effect.forkScoped);

  const thingOf = (template: Follower): UpdatableThing => {
    const { id, name, image } = template;
    const { image: latest = image, newerThan = [], why } = answers.get(questionOf(template)) ?? {};
    const isNewer = newerThan.includes(image) && digestOf(latest) !== digestOf(image);
    return {
      id,
      name,
      version: buildOf(image),
      newer: isNewer ? newerName(latest, image) : undefined,
      problem: isNewer ? undefined : why,
      place: { page: "templates", row: id },
      update: () =>
        Effect.flatMap(templates.changeImage(template, latest), (isDone) =>
          isDone ? Effect.void : Effect.fail(new UpdateFailed({ detail: "The template was changed meanwhile" })),
        ),
    };
  };

  return TemplateImages.of({
    pinned,
    updates: {
      id: TEMPLATES,
      title: "Sandbox templates",
      all: Effect.map(templates.list, (all) => all.filter(isFollower).map(thingOf)),
      check,
    },
  });
});

export const TemplateImagesLive = Layer.effect(TemplateImages, makeTemplateImages()).pipe(Layer.provide(NoRedirects));
