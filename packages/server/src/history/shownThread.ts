import { LevelId } from "@loft/domain/LevelId";
import { ProfileId } from "@loft/domain/Profile";
import { ThreadSettings } from "@loft/domain/Settings";
import { Thread } from "@loft/domain/Thread";
import type { InsteadOf } from "@loft/domain/Thread";
import * as Schema from "effect/Schema";

import { KeptInstead } from "./ThreadStore.ts";

/** As it is shown, but for what is left out there if there is none. */
export const ThreadRow = Schema.Struct({
  ...Thread.fields,
  context: Schema.NullOr(Schema.Int),
  cache: Schema.NullOr(Schema.Int),
  held: Schema.Int,
  resumesAt: Schema.NullOr(Schema.Finite),
  wakesAt: Schema.NullOr(Schema.Finite),
  wakesCount: Schema.Int,
  queuedAt: Schema.NullOr(Schema.Finite),
  settings: Schema.NullOr(ThreadSettings),
  settingsUntil: Schema.NullOr(Schema.Finite),
  level: Schema.NullOr(LevelId),
  levelChosenAt: Schema.NullOr(Schema.Finite),
  reopenedAt: Schema.NullOr(Schema.Finite),
  isKeptOpen: Schema.Boolean,
  isQuiet: Schema.Boolean,
  profile: Schema.NullOr(Schema.Struct({ id: Schema.NullOr(ProfileId), name: Schema.String })),
  leftCalls: Schema.NullOr(Thread.fields.leftCalls.schema),
  endedCalls: Schema.NullOr(Thread.fields.endedCalls.schema),
  equipment: Schema.NullOr(Thread.fields.equipment.schema),
  insteadOf: Schema.NullOr(KeptInstead),
});

const shownInstead = ({ choice: { model, engine, setup }, why, until }: KeptInstead): InsteadOf => ({
  model,
  engine,
  ...(setup === null ? {} : { profile: setup.profile }),
  why,
  until,
});
export const shownOf = ({
  profile,
  speed = "normal",
  context,
  cache,
  held,
  resumesAt,
  wakesAt,
  wakesCount,
  queuedAt,
  settings,
  settingsUntil,
  level,
  levelChosenAt,
  reopenedAt,
  isKeptOpen,
  isQuiet,
  leftCalls,
  endedCalls,
  equipment,
  insteadOf,
  ...thread
}: typeof ThreadRow.Type): Thread => ({
  ...thread,
  ...(profile === null ? {} : { profile }),
  ...(speed === "normal" ? {} : { speed }),
  ...(context === null ? {} : { context }),
  ...(cache === null ? {} : { cache }),
  ...(held === 0 ? {} : { held }),
  ...(resumesAt === null ? {} : { resumesAt }),
  ...(wakesAt === null ? {} : { wakesAt, wakesCount }),
  ...(queuedAt === null ? {} : { queuedAt }),
  ...(settings === null || settingsUntil === null ? {} : { settings: { settings, until: settingsUntil } }),
  ...(level === null ? {} : { level }),
  ...(levelChosenAt === null ? {} : { levelChosenAt }),
  ...(reopenedAt === null ? {} : { reopenedAt }),
  ...(isKeptOpen ? { isKeptOpen } : {}),
  ...(isQuiet ? { isQuiet } : {}),
  ...(leftCalls === null ? {} : { leftCalls }),
  ...(endedCalls === null ? {} : { endedCalls }),
  ...(equipment === null ? {} : { equipment }),
  ...(insteadOf === null ? {} : { insteadOf: shownInstead(insteadOf) }),
});
