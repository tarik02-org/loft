import type { NotFound } from "@loft/domain/error";
import { renderMention } from "@loft/domain/Mention";
import type { Holding } from "@loft/domain/Policy";
import type { ProjectId } from "@loft/domain/Project";
import type { SettingsPart } from "@loft/domain/SettingsPart";
import { settingsId } from "@loft/domain/settingsLinks";
import type { SettingsTarget } from "@loft/domain/settingsLinks";
import { pageLinked, partLinked, settingsTitle } from "@loft/domain/settingsPages";
import type { KnownPageName, PAGES } from "@loft/domain/settingsPages";
import { knownSetting } from "@loft/domain/settingValues";
import { resolve, sourceName } from "@loft/domain/Settings";
import type { Layer, Source } from "@loft/domain/Settings";
import * as Effect from "effect/Effect";

import { Ceilings } from "../threads/Ceilings.ts";
import type { Asker } from "../threads/readable.ts";
import { makeReadable } from "../threads/readable.ts";
import { Projects } from "../projects/Projects.ts";
import { makeSettingsAt } from "../starting/settingsAt.ts";

/** A place that a call of an agent reaches, with what people call it. */
export interface PlaceInReach {
  readonly at: Holding;
  readonly name: string;
}

const placeOf = ({ kind, id }: Source, places: ReadonlyArray<PlaceInReach>): Holding | undefined =>
  kind === "global"
    ? { _tag: "Everywhere" }
    : places.find(
        ({ at }) =>
          (kind === "project" && at._tag === "Project" && at.projectId === id) ||
          (kind === "zone" && at._tag === "Zone" && at.zoneId === id),
      )?.at;

/** What agents are told of settings: what there is, what it says for their project, and who says that. */
export const makeSettingsToRead = Effect.fn("makeSettingsToRead")(function* (projectId: ProjectId) {
  const ceilings = yield* Ceilings;
  const projects = yield* Projects;
  const readable = yield* makeReadable(projectId);
  const { layers, named } = yield* makeSettingsAt();

  /** Those whose settings count for the project, the nearest first, as far as all who have a hand in the call reach them. */
  const places = Effect.fn("settingsToRead.places")(function* (call: Asker) {
    const { own, parents } = yield* projects.equipped(projectId);
    const ceiling = yield* ceilings.of(call);
    const near = yield* Effect.filter([own, ...parents.toReversed()], ({ id }) =>
      Effect.map(readable.project(id, call, "act"), (one) => one !== undefined),
    );
    const zone = (yield* layers({ _tag: "Project", projectId })).find(({ source }) => source.kind === "zone")?.source;
    return [
      ...near.map(({ id, name }): PlaceInReach => ({ at: { _tag: "Project", projectId: id }, name })),
      ...(zone !== undefined && (ceiling?.reachesZone(own.zoneId) ?? true)
        ? [{ at: { _tag: "Zone", zoneId: own.zoneId }, name: zone.name } as const]
        : []),
      ...((ceiling?.reachesZone(null) ?? true) ? [{ at: { _tag: "Everywhere" }, name: "Everywhere" } as const] : []),
    ];
  });

  const textOf = Effect.fnUntraced(function* (
    { page, row }: SettingsTarget,
    part: SettingsPart,
    within: ReadonlyArray<Layer>,
    near: ReadonlyArray<PlaceInReach>,
  ) {
    const known = knownSetting(page, row);
    const { words, source } = known?.value(resolve(within), yield* named(within)) ?? {};
    // Somebody outside is not told what a project is called that they do not reach.
    const by =
      source === undefined
        ? "the usual value"
        : source.kind === "preset" || placeOf(source, near) !== undefined
          ? `from ${sourceName(source)}`
          : "from a place above";
    // What a preset says, or a place out of reach, is seen in the project.
    const at = source === undefined ? undefined : (placeOf(source, near) ?? near[0]?.at);
    return {
      link: renderMention({
        kind: "settings",
        id: settingsId({ at: at ?? { _tag: "Everywhere" }, page, ...(row === undefined ? {} : { row }) }),
        label: part.title,
      }),
      text: [
        ...(part.description === undefined ? [] : [part.description]),
        ...(words === undefined ? [] : [`Now: ${words}, ${by}.`]),
        ...(known === undefined
          ? []
          : [
              known.proposable === undefined
                ? "Only the person changes it."
                : `\`propose_setting\` takes ${known.proposable.takes}.`,
            ]),
      ].join(" "),
    };
  });

  return {
    places,
    /** In a line, as it is for the project. */
    line: Effect.fn("settingsToRead.line")(function* (target: SettingsTarget, part: SettingsPart, call: Asker) {
      const within = yield* layers({ _tag: "Project", projectId });
      const { link, text } = yield* textOf(target, part, within, yield* places(call));
      const page = pageLinked(target)?.title;
      return `- ${link}${page === undefined ? "" : ` in ${page}`}: ${text}`;
    }),
    /** What a link leads to, and its value there; nothing for a place that the call does not reach. */
    about: Effect.fn("settingsToRead.about")(function* (
      target: SettingsTarget,
      call: Asker,
    ): Effect.fn.Return<string | undefined, NotFound> {
      const near = yield* places(call);
      const isNear = (at: Holding) =>
        near.some((one) => settingsId({ ...target, at: one.at }) === settingsId({ ...target, at }));
      if (!isNear(target.at)) {
        return undefined;
      }
      const title = settingsTitle(target);
      const part = partLinked(target);
      const page = pageLinked(target);
      const where = near.find(({ at }) => settingsId({ ...target, at }) === settingsId(target))?.name ?? "";
      if (part === undefined || page === undefined) {
        return `${title ?? target.page}, ${where}\n\nThe person sees it when they press the link. What is there is not told here.`;
      }
      const { text } = yield* textOf(target, part, yield* layers(target.at), near);
      return `${part.title}, in ${page.title}, ${where}\n\n${text}`;
    }),
  };
});

/** A page by itself, in a line. */
export const pageLine = ({ name, title }: (typeof PAGES)[KnownPageName]) =>
  `- ${renderMention({ kind: "settings", id: settingsId({ at: { _tag: "Everywhere" }, page: name }), label: title })}`;
