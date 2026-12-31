import * as Schema from "effect/Schema";

import { SettingsPageId } from "./SettingsPlace.ts";

/**
 * A connection that a person has turned off, by its row in the settings: an account, a server, a bot, a provider of models,
 * an environment over SSH, an access from outside.
 * It keeps its sign-in, its zones and all that is said of it, and nothing uses it until it is turned on again.
 */
export const TurnedOff = Schema.Struct({
  page: SettingsPageId,
  row: Schema.NonEmptyString.check(Schema.isMaxLength(200)),
});
export type TurnedOff = typeof TurnedOff.Type;

/** The page of the providers of models, each in a row of its name: services with a key, and programs with an account. */
export const PROVIDERS = "apis" as const satisfies SettingsPageId;

/** The page of environments, each in a row of its ID. Only one over SSH can be turned off. */
export const ENVIRONMENTS = "environments" as const satisfies SettingsPageId;

/** The page of how to sign in, with each access from outside in a row of its ID: a token, or a program that signed in. */
export const ACCESSES = "security" as const satisfies SettingsPageId;

/** For agents and people, of one by its name. */
export const isOffText = (name: string): string => `${name} is turned off in Settings.`;
