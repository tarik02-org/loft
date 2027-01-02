import type { Mention, Sign } from "@loft/domain/Mention";
import type { PluginId } from "@loft/domain/Plugin";
import * as SearchWords from "@loft/utils/SearchWords";

import type { SlashCommand } from "#/commands/slash.ts";
import type { Mentionable } from "#/message/mentionable.ts";
import type { SlashCommands } from "#/message/useSlashCommands.ts";

// What is offered in a message once somebody has typed a sign, and how it is chosen by keys. Each app draws it.

/** What was typed, and what to do with what is chosen for it. */
export interface Suggesting {
  readonly sign: Sign;
  readonly query: string;
  /** What stands right before the sign and belongs to it, as in `acme/app#12`. */
  readonly before?: string | undefined;
  /** Whether nothing stands before it, as before a command. */
  readonly isAtStart: boolean;
  readonly choose: (chosen: Mention) => void;
  /** Writes a text in its place. */
  readonly write: (text: string) => void;
}

/** Something that a plugin offers. */
export interface OfferedRow {
  readonly plugin: PluginId;
  readonly kind: string;
  readonly id: string;
  readonly label: string;
  readonly hint?: string | undefined;
  readonly tag?: string | undefined;
  readonly isBot?: boolean | undefined;
  readonly onChoose?: (() => void) | undefined;
}
/** A place that a plugin asks, while it is asked or if it did not answer. */
interface AskedPlace {
  readonly id: string;
  readonly name: string;
  readonly problem?: string | undefined;
}
interface OfferedGroup<Row> {
  readonly key: string;
  readonly title: string;
  readonly rows: ReadonlyArray<Row>;
  /** For what comes later than the rest: how many rows it has at most. */
  readonly rowsLater?: number | undefined;
  /** Whether no more of these come. */
  readonly isComplete?: boolean | undefined;
  readonly notes: ReadonlyArray<AskedPlace>;
}

/** What it is, by which an app gives it an icon. */
export type OptionOf<Row> =
  | { readonly _tag: "Command"; readonly command: SlashCommand }
  | { readonly _tag: "Own"; readonly mention: Mention & { readonly kind: Mentionable["kind"] } }
  | { readonly _tag: "Plugin"; readonly mention: Mention; readonly row: Row };

export interface Option<Row> {
  /** By itself and not by its place: others may come in above it while it is highlighted. */
  readonly key: string;
  readonly label: string;
  /** What is typed for it. */
  readonly id: string;
  readonly of: OptionOf<Row>;
  readonly hint: string;
  /** What is typed for it, where its ID has more. */
  readonly name?: string | undefined;
  readonly tag?: string | undefined;
  readonly isBot: boolean;
  /** Whether its hint is a sentence. */
  readonly isExplained: boolean;
  /** Whether what tells it from others stands right behind its name. */
  readonly isNamed: boolean;
}

export interface Section<Row> {
  readonly key: string;
  readonly title: string;
  readonly options: ReadonlyArray<Option<Row>>;
  readonly notes: ReadonlyArray<AskedPlace>;
  /** So many rows may come yet. They have their place from the first, as nothing may move for them. */
  readonly rowsLater?: number | undefined;
}

/** How well the best of a section is what was typed. */
const rankIn = ({ options }: Section<unknown>, query: string): number =>
  Math.min(
    ...options.flatMap(({ label, name = label }) => [label, name]).map((name) => SearchWords.rankOf(name, query)),
  );

/** One's own things by how well they fit, and then what comes later. */
const inOrder = <Row>(sections: ReadonlyArray<Section<Row>>, query: string): ReadonlyArray<Section<Row>> => {
  const own = sections.filter(({ rowsLater }) => rowsLater === undefined);
  return [
    ...own.toSorted((one, other) => rankIn(one, query) - rankIn(other, query)),
    ...sections.filter((section) => !own.includes(section)),
  ];
};

const ofCommand = (command: SlashCommand): Option<never> => ({
  key: `command ${command.id}`,
  label: command.slash.word,
  id: command.slash.word,
  of: { _tag: "Command", command },
  hint: command.title.replace(/…$/, ""),
  isBot: false,
  isExplained: true,
  isNamed: false,
});

const ofLoft = ({ kind, id, label, hint, name }: Mentionable): Option<never> => ({
  key: `${kind} ${id}`,
  label,
  id,
  of: { _tag: "Own", mention: { kind, id, label } },
  hint: hint || kind,
  name,
  isBot: false,
  isExplained: kind === "skill",
  isNamed: false,
});

type Later = Pick<OfferedGroup<unknown>, "rowsLater" | "rows" | "notes">;
/** How many rows have a place there beside those that are there. Why somebody did not answer takes one too. */
const leftIn = ({ rowsLater = 0, rows, notes }: Later): number =>
  Math.max(0, rowsLater - rows.length - notes.filter(({ problem }) => problem !== undefined).length);

const ofPlugin = <Row extends OfferedRow>({
  key,
  title,
  rows,
  notes,
  rowsLater,
  isComplete = false,
}: OfferedGroup<Row>): Section<Row> => ({
  key,
  title,
  notes,
  rowsLater: rowsLater === undefined ? undefined : isComplete ? 0 : leftIn({ rowsLater, rows, notes }),
  options: rows.map((row) => {
    const { plugin, kind, id, label, hint = "", tag, isBot = false } = row;
    return {
      key: `${plugin}/${kind} ${id}`,
      label,
      id,
      of: { _tag: "Plugin", mention: { plugin, kind, id, label }, row },
      hint,
      tag,
      isBot,
      isExplained: false,
      isNamed: true,
    };
  }),
});

interface OfferedOptions<Row> {
  readonly suggesting: Suggesting;
  /** Those that a message can begin with, where one is being begun. */
  readonly commands: SlashCommands | undefined;
  /** What Loft offers itself. */
  readonly own: ReadonlyArray<Mentionable>;
  readonly groups: ReadonlyArray<OfferedGroup<Row>>;
  /** Threads that were not at hand; nothing where they are not looked for. */
  readonly older?: OlderOffered | undefined;
}

export interface OlderOffered {
  readonly rows: ReadonlyArray<Mentionable>;
  /** Whether no more of these come. */
  readonly isComplete: boolean;
}
/** So many of them. */
const MOST_OLDER = 3;

/** All that is offered, and what a key does with it. */
export interface Offered<Row> {
  readonly sections: ReadonlyArray<Section<Row>>;
  readonly options: ReadonlyArray<Option<Row>>;
  /**
   * The place of rows that did not come in the end. The list is shorter by that, and whoever draws it over the field
   * leaves this much free below it, or all that is above would come down.
   */
  readonly free: { readonly rows: number; readonly hasTitle: boolean };
  /** What the list is called for who cannot see it. */
  readonly title: string;
  /** Whether each section says what it has. */
  readonly areTitled: boolean;
  readonly choose: (option: Option<Row>) => void;
  /** Whether the list took a key, by its name in the browser. `point` is told of another one that is highlighted. */
  readonly press: (key: string, current: number, point: (option: Option<Row>) => void) => boolean;
}

export function offeredFor<Row extends OfferedRow>({
  suggesting,
  commands,
  own,
  groups,
  older,
}: OfferedOptions<Row>): Offered<Row> {
  const { sign, query } = suggesting;
  const old = older && { rows: older.rows.slice(0, MOST_OLDER), rowsLater: MOST_OLDER, notes: [] };
  const oldIds = new Set(old?.rows.map(({ id }) => id));
  const atHand = own.filter(({ id }) => !oldIds.has(id));
  const calls = sign === "/" && suggesting.isAtStart ? commands : undefined;
  const called = calls?.offered(query) ?? [];
  const sections: ReadonlyArray<Section<Row>> = [
    ...(called.length === 0 ? [] : [{ key: "commands", title: "Commands", options: called.map(ofCommand), notes: [] }]),
    ...inOrder(
      [
        ...groups
          .filter(
            ({ rows, notes, rowsLater, isComplete = false }) =>
              rows.length + notes.length > 0 || (rowsLater !== undefined && !isComplete),
          )
          .map(ofPlugin),
        ...(atHand.length === 0
          ? []
          : [{ key: "loft", title: calls === undefined ? "Loft" : "Skills", options: atHand.map(ofLoft), notes: [] }]),
      ],
      query,
    ),
    ...(old === undefined || older === undefined || (older.isComplete && old.rows.length === 0)
      ? []
      : [
          {
            key: "older",
            title: "Older threads",
            options: old.rows.map(ofLoft),
            notes: [],
            rowsLater: older.isComplete ? 0 : leftIn(old),
          },
        ]),
  ];
  const options = sections.flatMap((section) => section.options);
  const over: ReadonlyArray<Later> = [
    ...groups.filter(({ isComplete = false }) => isComplete),
    ...(old !== undefined && older?.isComplete === true ? [old] : []),
  ];
  const free = {
    rows: over.reduce((sum, group) => sum + leftIn(group), 0),
    hasTitle: over.some(({ rows, notes }) => rows.length + notes.length === 0),
  };
  const choose = ({ of }: Option<Row>) => {
    switch (of._tag) {
      case "Plugin":
        of.row.onChoose?.();
        suggesting.choose(of.mention);
        break;
      case "Own":
        suggesting.choose(of.mention);
        break;
      case "Command": {
        const { slash } = of.command;
        if (slash.takes === undefined || slash.isChoice === true) {
          calls?.run(of.command);
        } else {
          suggesting.write(`/${slash.word} `);
        }
      }
    }
  };
  return {
    sections,
    options,
    free,
    title: sign === "@" || sign === "#" ? "Mention" : calls === undefined ? "Skill" : "Command or skill",
    areTitled: groups.length > 0 || calls !== undefined || sections.some(({ key }) => key === "older"),
    choose,
    press: (key, current, point) => {
      const chosen = options[current];
      if (chosen === undefined) {
        return false;
      }
      const goTo = (index: number) => {
        const next = options[(index + options.length) % options.length];
        if (next !== undefined) {
          point(next);
        }
      };
      switch (key) {
        case "ArrowDown":
          goTo(current + 1);
          return true;
        case "ArrowUp":
          goTo(current - 1);
          return true;
        case "Enter":
        case "Tab":
          if (key === "Enter" && chosen.of._tag === "Command" && chosen.id === query) {
            // Who has written all of it need not say it twice.
            calls?.run(chosen.of.command);
          } else {
            choose(chosen);
          }
          return true;
        case " ": {
          // Who has written a whole name goes on writing. Other signs stand before spaces too often.
          const named = options.filter(({ id, name = id }) => name === query);
          const ownOne = named.find(({ name }) => name === undefined);
          const whole = sign !== "$" ? undefined : (ownOne ?? (named.length === 1 ? named[0] : undefined));
          if (whole !== undefined) {
            choose(whole);
          }
          return whole !== undefined;
        }
        default:
          return false;
      }
    },
  };
}

/** The highlighted one: the first, if the one that was pointed at is not there or something else was typed. */
export const currentIn = (
  options: ReadonlyArray<{ readonly key: string }>,
  pointed: { readonly query: string; readonly key: string } | undefined,
  query: string,
): number =>
  Math.max(
    0,
    options.findIndex(({ key }) => pointed?.query === query && key === pointed.key),
  );
