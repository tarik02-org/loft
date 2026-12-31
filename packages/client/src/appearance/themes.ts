import { BuiltInId } from "@loft/domain/Theme";
import type { Appearance, Look, ThemeId } from "@loft/domain/Theme";
import * as Schema from "effect/Schema";

import { builtIn } from "#/appearance/builtInThemes.ts";

export interface NamedTheme {
  readonly id: ThemeId;
  readonly name: string;
  readonly base: BuiltInId;
  readonly look: Look;
  readonly isBuiltIn: boolean;
}

const isBuiltIn = Schema.is(BuiltInId);

/** The theme with an ID; the usual one for one that is gone. */
export function themeOf({ themes }: Appearance, id: ThemeId): NamedTheme {
  const own = themes.find((theme) => theme.id === id);
  if (own !== undefined) {
    return { ...own, isBuiltIn: false };
  }
  const { id: base, name, look } = builtIn(isBuiltIn(id) ? id : "loft");
  return { id, name, base, look, isBuiltIn: true };
}
