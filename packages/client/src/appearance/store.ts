import type { Appearance, AppearanceChange, Chosen, Look, Mode, Theme, ThemeId } from "@loft/domain/Theme";
import { LONGEST_THEME_NAME, OwnThemeId, USUAL } from "@loft/domain/Theme";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { createStore } from "zustand";

import type { NamedTheme } from "#/appearance/themes.ts";

/** Saved once nothing has changed for a moment. */
const QUIET = Duration.millis(400);
const AGAIN = Duration.seconds(2);

/** The server, as the store needs it. With `isLast` the page may be gone before it answers. */
export interface AppearanceServer {
  readonly change: (change: AppearanceChange, isLast: boolean) => Effect.Effect<Appearance, { readonly _tag: string }>;
}

export interface AppearanceStore {
  /** With what is not saved yet; nothing until the server has said something. */
  readonly current: () => Appearance | undefined;
  /** Whether the server has not taken the last change, which is tried again. */
  readonly isBehind: () => boolean;
  readonly subscribe: (listener: () => void) => () => void;
  /** What the server says now, which may be older than what it has answered to a change. */
  readonly hear: (appearance: Appearance) => void;
  /** Changes the theme that is on. One that everybody has stays, and a copy of it is on then. */
  readonly change: (theme: NamedTheme, look: Look) => void;
  readonly put: (theme: Theme) => void;
  readonly remove: (id: OwnThemeId) => void;
  readonly choose: (chosen: Partial<Chosen>) => void;
  /** Sends what is not saved yet: the page may be gone in a moment. */
  readonly flush: () => void;
}

/** A name that no other theme has, with what is wanted behind it, and a number if need be. A long one is cut for that. */
export function freeName(name: string, themes: ReadonlyArray<Pick<Theme, "name">>, behind = ""): string {
  const taken = new Set(themes.map((theme) => theme.name));
  const endingIn = (end: string) => `${Excerpt.clip(name, LONGEST_THEME_NAME - end.length).trimEnd()}${end}`;
  let free = endingIn(behind);
  for (let number = 2; taken.has(free); number += 1) {
    free = endingIn(`${behind} ${number}`);
  }
  return free;
}

export const newThemeId = (): OwnThemeId => OwnThemeId.make(crypto.randomUUID());

/** What the page knows of its appearance: what the server has said, and over that what was changed here since. */
export function makeAppearanceStore(
  server: AppearanceServer,
  onChange: (appearance: Appearance) => void,
): AppearanceStore {
  const seen = createStore<{ readonly shown: Appearance | undefined; readonly isBehind: boolean }>(() => ({
    shown: undefined,
    isBehind: false,
  }));
  let told: Appearance | undefined;
  /** Changed here, and not known to be on the server. */
  const themes = new Map<OwnThemeId, Theme>();
  const removed = new Set<OwnThemeId>();
  let chosen: Chosen | undefined;
  let changes = 0;
  let isWorking = false;

  const show = (now: { readonly isBehind?: boolean } = {}) => {
    let { shown } = seen.getState();
    if (told !== undefined) {
      const known = told.themes.filter(({ id }) => !removed.has(id));
      const isNew = ({ id }: Theme) => !known.some((theme) => theme.id === id);
      shown = {
        revision: told.revision,
        themes: [...known.map((theme) => themes.get(theme.id) ?? theme), ...[...themes.values()].filter(isNew)],
        chosen: chosen ?? told.chosen,
      };
      onChange(shown);
    }
    seen.setState({ shown, ...now });
  };
  const take = (appearance: Appearance) => {
    if (told === undefined || appearance.revision >= told.revision) {
      told = appearance;
    }
  };

  /** Everything there is to send. */
  const unsaved = (): AppearanceChange => ({
    save: [...themes.values()],
    ...(chosen === undefined ? {} : { chosen }),
    remove: [...removed],
  });
  const send = Effect.gen(function* () {
    const change = unsaved();
    take(yield* server.change(change, false));
    // What was changed once more meanwhile is sent again.
    for (const theme of change.save) {
      if (themes.get(theme.id) === theme) {
        themes.delete(theme.id);
      }
    }
    for (const id of change.remove) {
      removed.delete(id);
    }
    if (chosen === change.chosen) {
      chosen = undefined;
    }
  });
  const isDone = () => themes.size === 0 && removed.size === 0 && chosen === undefined;
  const work = Effect.gen(function* () {
    while (!isDone()) {
      let before = -1;
      while (before !== changes) {
        before = changes;
        yield* Effect.sleep(QUIET);
      }
      yield* send.pipe(
        Effect.matchEffect({
          onSuccess: () =>
            Effect.sync(() => {
              show({ isBehind: false });
            }),
          onFailure: () =>
            Effect.sync(() => {
              show({ isBehind: true });
            }).pipe(Effect.andThen(Effect.sleep(AGAIN))),
        }),
      );
    }
  });
  const changed = () => {
    changes += 1;
    show();
    if (!isWorking) {
      isWorking = true;
      Effect.runCallback(work, {
        onExit: () => {
          isWorking = false;
          if (!isDone()) {
            changed();
          }
        },
      });
    }
  };
  const put = (theme: Theme) => {
    removed.delete(theme.id);
    themes.set(theme.id, theme);
    changed();
  };
  const choose = (part: Partial<Chosen>) => {
    const { shown } = seen.getState();
    if (shown !== undefined) {
      chosen = { ...shown.chosen, ...part };
      changed();
    }
  };

  return {
    current: () => seen.getState().shown,
    isBehind: () => seen.getState().isBehind,
    subscribe: seen.subscribe,
    hear: (appearance) => {
      take(appearance);
      show();
    },
    change: ({ id, name, base, isBuiltIn }, look) => {
      const { shown } = seen.getState();
      if (shown === undefined) {
        return;
      }
      if (!isBuiltIn) {
        put({ id: OwnThemeId.make(id), name, base, look });
        return;
      }
      const copy = { id: newThemeId(), name: freeName(name, shown.themes, ", changed"), base, look };
      const { light, dark } = shown.chosen;
      const on = (other: ThemeId) => (other === id ? copy.id : other);
      themes.set(copy.id, copy);
      choose({ light: on(light), dark: on(dark) });
    },
    put,
    choose,
    remove: (id) => {
      const { shown } = seen.getState();
      themes.delete(id);
      removed.add(id);
      if (shown !== undefined) {
        const { light, dark } = shown.chosen;
        const off = (other: ThemeId, mode: Mode) => (other === id ? USUAL[mode] : other);
        if (light === id || dark === id) {
          chosen = { ...shown.chosen, light: off(light, "light"), dark: off(dark, "dark") };
        }
      }
      changed();
    },
    flush: () => {
      if (!isDone()) {
        Effect.runFork(Effect.ignore(server.change(unsaved(), true)));
      }
    },
  };
}
