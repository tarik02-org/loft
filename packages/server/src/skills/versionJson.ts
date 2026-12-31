import { SkillVersion } from "@loft/domain/Skill";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const encode = Schema.encodeEffect(Schema.fromJsonString(SkillVersion));

/** A version as stores keep it: without its files, which are rows of their own. */
export const versionJson = ({ digest, commit, description, notes }: SkillVersion) =>
  Effect.orDie(encode({ digest, commit, description, notes }));
