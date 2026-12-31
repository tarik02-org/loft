import { inserted, rejectable } from "@loft/database/statements";
import { makeFitting, rows, uuid } from "@loft/database/Store";
import * as Profile from "@loft/domain/Profile";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { StoredSpeed } from "../history/StoredSpeed.ts";
import { ProfileStore } from "./ProfileStore.ts";

const encodeCompactAt = Schema.encodeEffect(Schema.fromJsonString(Schema.NullOr(Profile.CompactAt)));
const encodeOptions = Schema.encodeEffect(Schema.fromJsonString(Profile.Setup.fields.options));
const encodeNext = Schema.encodeEffect(Schema.fromJsonString(Schema.NullOr(Profile.Chosen)));

const Row = Schema.Struct({
  ...Profile.Profile.fields,
  speed: StoredSpeed,
  purpose: Schema.NullOr(Schema.String),
  handover: Schema.NullOr(Schema.String),
  next: Schema.NullOr(Profile.Chosen),
});
const asProfiles = rows(Row);
const asIds = rows(Schema.Struct({ id: Profile.ProfileId }));
const profileOf = ({ purpose, handover, next, ...profile }: typeof Row.Type): Profile.Profile => ({
  ...profile,
  ...(purpose === null ? {} : { purpose }),
  ...(handover === null ? {} : { handover }),
  ...(next === null ? {} : { next }),
});

const columns = Effect.fnUntraced(function* (input: Profile.SaveProfile) {
  return {
    compactAt: yield* encodeCompactAt(input.compactAt),
    options: yield* encodeOptions(input.options),
    next: yield* encodeNext(input.next ?? null),
  };
}, Effect.orDie);

export const makeProfileStore = Effect.fn("makeProfileStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fitting = (yield* makeFitting)("profiles", Row);

  const profiles = (condition: Statement.Fragment) => sql`
    SELECT id::text, name, purpose, engine, model, effort, speed, compact_at AS "compactAt", max_steps AS "maxSteps", handover, options, next
    FROM profiles WHERE ${condition} ORDER BY lower(name)
  `;

  return ProfileStore.of({
    list: Effect.map(profiles(sql`true`).pipe(fitting), (found) => found.map(profileOf)),
    get: (id) => Effect.map(profiles(sql`id = ${uuid(id)}`).pipe(asProfiles), ([one]) => one && profileOf(one)),
    add: Effect.fn("ProfileStore.add")(function* (input, newId) {
      const { compactAt, options, next } = yield* columns(input);
      const { name, purpose = null, engine, model, effort, speed = "normal", maxSteps, handover = null } = input;
      const { id } = yield* sql`
        INSERT INTO profiles (id, name, purpose, engine, model, effort, speed, compact_at, max_steps, handover, options, next) VALUES (
          ${newId ?? sql`DEFAULT`}, ${name}, ${purpose}, ${engine}, ${model}, ${effort}, ${speed},
          nullif(${compactAt}::text::jsonb, 'null'), ${maxSteps}, ${handover}, ${options}::text::jsonb, nullif(${next}::text::jsonb, 'null')
        ) RETURNING id::text
      `.pipe(asIds, rejectable, inserted);
      return id;
    }),
    change: Effect.fn("ProfileStore.change")(function* (id, input) {
      const { compactAt, options, next } = yield* columns(input);
      const { name, purpose = null, engine, model, effort, speed = "normal", maxSteps, handover = null } = input;
      yield* rejectable(sql`
        UPDATE profiles SET name = ${name}, purpose = ${purpose}, engine = ${engine}, model = ${model}, effort = ${effort}, speed = ${speed},
          compact_at = nullif(${compactAt}::text::jsonb, 'null'), max_steps = ${maxSteps}, handover = ${handover},
          options = ${options}::text::jsonb, next = nullif(${next}::text::jsonb, 'null')
        WHERE id = ${uuid(id)}
      `);
    }),
    remove: (id) => Effect.asVoid(sql`DELETE FROM profiles WHERE id = ${uuid(id)}`),
  });
});

export const ProfileStoreLive = Layer.effect(ProfileStore, makeProfileStore());
