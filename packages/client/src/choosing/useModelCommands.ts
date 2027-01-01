import { choosable } from "@loft/domain/Level";
import { eachModel } from "@loft/domain/whoRuns";

import type { LevelChoice } from "#/choosing/levelNow.ts";
import type { useModelNow } from "#/choosing/modelNow.ts";
import { choosing, namesOf } from "#/choosing/picking.ts";
import type { Opened } from "#/choosing/picking.ts";
import { useCommands } from "#/commands/offers.ts";
import { meant } from "#/commands/slash.ts";
import { useEngineNames } from "#/queries/engineNames.ts";

interface ModelCommandsOptions {
  /** Where it is not the choice of a message. */
  readonly isOff: boolean;
  readonly now: ReturnType<typeof useModelNow>;
  readonly level: LevelChoice | undefined;
  /** Whether there is a conversation, which another engine would go on with. */
  readonly canHandOver: boolean;
  /** How the list is open; nothing while it is closed. */
  readonly opened: Opened | undefined;
  readonly setOpened: (opened: Opened | undefined) => void;
  readonly isInSight: () => boolean;
}

/** Commands for what is chosen with the model. With a name each takes what is meant by it, and opens the list otherwise. */
export function useModelCommands({
  isOff,
  now: { picked, ways, levelNow },
  level,
  canHandOver,
  opened,
  setOpened,
  isInSight,
}: ModelCommandsOptions): void {
  const { models, profiles, settings } = picked;
  const engineName = useEngineNames();
  const open = opened !== undefined;
  useCommands(
    {
      "model.choose": !isOff
        ? (called) => {
            const wanted = called?.text ?? "";
            const one = meant([...profiles, ...eachModel(settings, models).map(([first]) => first)], wanted, namesOf);
            if (one !== undefined) {
              choosing(picked).pick(one);
            } else {
              setOpened(open ? undefined : { words: wanted });
            }
          }
        : undefined,
      "thread.handOver":
        !isOff && canHandOver && new Set(models.map(({ engine }) => engine)).size > 1
          ? (called) => {
              const wanted = called?.text ?? "";
              const able = new Set(ways.map(({ engine }) => engine));
              const engine = meant([...able], wanted, (id) => [engineName(id)]);
              const one = meant(
                eachModel(settings, models).map(([first]) => first),
                wanted,
                namesOf,
              );
              if (engine !== undefined) {
                choosing(picked).chooseAgent(engine);
              } else if (one !== undefined) {
                choosing(picked).pick(one);
              } else {
                setOpened(open ? undefined : { words: wanted, at: "agent" });
              }
            }
          : undefined,
      "level.choose":
        !isOff && level !== undefined
          ? (called) => {
              const one = meant(choosable(levelNow.made), called?.text ?? "", ({ name: levelName }) => [levelName]);
              if (one !== undefined && levelNow.visible.includes(one) && !level.above?.source.enforced) {
                level.onChange(one.id);
              } else {
                setOpened(open ? undefined : { words: "", at: "level" });
              }
            }
          : undefined,
    },
    { when: isInSight, isInDialog: open },
  );
}
