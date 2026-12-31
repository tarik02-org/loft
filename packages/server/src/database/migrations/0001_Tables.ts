import * as Effect from "effect/Effect";

import { credentials } from "./0001/credentials.ts";
import { environments } from "./0001/environments.ts";
import { history } from "./0001/history.ts";
import { kept } from "./0001/kept.ts";
import { machines } from "./0001/machines.ts";
import { models } from "./0001/models.ts";
import { notifications } from "./0001/notifications.ts";
import { places } from "./0001/places.ts";
import { plugins } from "./0001/plugins.ts";
import { projects } from "./0001/projects.ts";
import { services } from "./0001/services.ts";
import { signIn } from "./0001/signIn.ts";
import { threads } from "./0001/threads.ts";

/** All tables of Loft but those of plugins. Tables refer to those in the files before theirs. */
export default Effect.gen(function* () {
  yield* signIn;
  yield* places;
  yield* environments;
  yield* projects;
  yield* models;
  yield* threads;
  yield* services;
  yield* credentials;
  yield* machines;
  yield* history;
  yield* kept;
  yield* notifications;
  yield* plugins;
});
