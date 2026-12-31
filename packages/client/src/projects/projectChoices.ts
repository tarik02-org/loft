import type * as Project from "@loft/domain/Project";
import { byId, lineTo } from "@loft/domain/projectTree";
import type { ThreadId } from "@loft/domain/Thread";
import * as SearchWords from "@loft/utils/SearchWords";

import { pathOf } from "#/projects/threadList.ts";

type Listed = Pick<Project.Project, "id" | "parentId" | "name" | "touchedAt">;

/** A thread, or a project. */
export type Where =
  | { readonly kind: "thread"; readonly id: ThreadId }
  | { readonly kind: "project"; readonly id: Project.ProjectId };

interface ProjectChoice {
  readonly id: Project.ProjectId;
  readonly name: string;
  /** What it is inside of. */
  readonly within: string;
}

/** One that there is not yet, called as somebody has typed. */
interface NewChoice {
  readonly name: string;
  /** The name of the one that it would be directly inside of; nothing at the top. */
  readonly inside: string | undefined;
  /** Whether another one is called so. That may be: names need not differ. */
  readonly isTaken: boolean;
}

/** Those that fit what somebody types, the last ones used first. */
export function projectsFound(
  all: ReadonlyArray<Listed>,
  among: ReadonlyArray<Listed>,
  typed: string,
): ReadonlyArray<ProjectChoice> {
  const known = byId(all);
  const words = SearchWords.of(typed);
  return among
    .map(({ id, name, parentId, touchedAt }) => ({
      id,
      name,
      touchedAt,
      within: pathOf(lineTo(known, parentId).map((one) => one.name)),
    }))
    .filter(({ name, within }) => SearchWords.areIn(`${within} ${name}`, words))
    .toSorted((one, other) => other.touchedAt - one.touchedAt);
}

const called = (name: string) => name.trim().toLowerCase();

/** The new one that somebody can have by what they type; nothing before they type. */
export function newChoiceOf(
  all: ReadonlyArray<Listed>,
  typed: string,
  parentId: Project.ProjectId | null,
): NewChoice | undefined {
  const name = typed.trim();
  return name === ""
    ? undefined
    : {
        name,
        inside: all.find(({ id }) => id === parentId)?.name,
        isTaken: all.some((one) => called(one.name) === called(name)),
      };
}
