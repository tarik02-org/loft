import type { EnvironmentId } from "@loft/domain/Environment";
import type { Project } from "@loft/domain/Project";
import type { Thread } from "@loft/domain/Thread";
import type { ComponentType, ReactNode } from "react";

import { Opening } from "../Opening.ts";

/** What stands before a fact. Whoever draws Loft has a sign for each. */
export type FactSign =
  | "branch"
  | "changes"
  | "context"
  | "cost"
  | "environment"
  | "issue"
  | "project"
  | "pull"
  | "pullDraft"
  | "repository"
  | "subagents"
  | "unplugged"
  | "zone";

/** Something that is known of a thread or a project, in a line of the card that comes as somebody points at it. */
export interface CardFact {
  /**
   * What it is, by which the card takes the few that count in the state that a thread is in. `branch`, `changes`, `pull`,
   * `environment`, `context` and `cost` are known to it; any other stands only among all facts.
   */
  readonly id: string;
  readonly sign: FactSign;
  readonly text: string;
  /** At its end, such as how the checks of a pull request do. */
  readonly end?: string;
  /** How that is, or all of it without an `end`. */
  readonly tone?: "bad" | "good" | "warning";
  /** Lines that came and went, at its end. */
  readonly lines?: { readonly added: number; readonly removed: number };
  /** In place of `text` where there is only room for a word or two. */
  readonly short?: string;
}

export interface FactsAsked {
  readonly project: Project;
  /** None for the card of a project. */
  readonly thread: Thread | undefined;
  /** Those that can be asked for something now. A look into another one would wake it. */
  readonly awake: ReadonlyArray<EnvironmentId>;
}

export interface CardFactsOf {
  /** Which it may have, so that their place is kept until they are known. */
  readonly ids: ReadonlyArray<string>;
  /** Where they stand among all. Loft's own are at 100, 200 and so on: the project, environments, subagents, context, cost. */
  readonly order: number;
  /**
   * Draws what it is given, with the facts, and nothing as long as they are not known. It is there only while the card is,
   * or is about to come.
   */
  readonly Facts: ComponentType<
    FactsAsked & { readonly children: (facts: ReadonlyArray<CardFact> | undefined) => ReactNode }
  >;
}

/** What the plugin knows of threads and projects at a glance, for the card beside the sidebar. */
export class CardFacts extends Opening<CardFacts, CardFactsOf>()("@loft/plugin/client/CardFacts") {}
