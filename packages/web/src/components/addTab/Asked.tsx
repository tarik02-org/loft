import type { PluginId } from "@loft/domain/Plugin";
import type { ChoicesProps } from "@loft/plugin/web/Choice";
import type { ComponentType, ReactNode } from "react";

import type { Kind } from "#/components/addTab/choices.ts";
import { PluginBoundary } from "#/components/plugins/PluginBoundary.tsx";

/** A kind whose choices are asked for, if they are. */
export interface Source extends Kind {
  readonly plugin?: PluginId;
  readonly Choices?: ComponentType<ChoicesProps> | undefined;
  /** Whether it is there only with something to choose. */
  readonly isOnlyChoices?: boolean;
}

interface AskedProps extends Omit<ChoicesProps, "children"> {
  readonly source: Source;
  readonly children: (kind: Kind) => ReactNode;
}

/** Asks for the choices of a kind, by the component that knows them. */
export function Asked({ source, children, ...asked }: AskedProps): ReactNode {
  const { Choices, plugin, ...kind } = source;
  if (Choices === undefined) {
    return children(kind);
  }
  const drawn = <Choices {...asked}>{(choices, isComing = false) => children({ ...kind, choices, isComing })}</Choices>;
  return plugin === undefined ? (
    drawn
  ) : (
    <PluginBoundary plugin={plugin} instead={children(kind)}>
      {drawn}
    </PluginBoundary>
  );
}

/** The same for all, one within the other, as each has a component for it. */
export function Kinds({
  sources,
  asked,
  children,
}: {
  readonly sources: ReadonlyArray<Source>;
  readonly asked: Pick<ChoicesProps, "project" | "query"> & { readonly page: string | undefined };
  readonly children: (kinds: ReadonlyArray<Kind>) => ReactNode;
}): ReactNode {
  const [first, ...rest] = sources;
  if (first === undefined) {
    return children([]);
  }
  const { page, query, project } = asked;
  return (
    <Asked source={first} project={project} query={query} isWanted={page === first.id || query.trim() !== ""}>
      {(kind) => (
        <Kinds sources={rest} asked={asked}>
          {(others) => {
            const [choice] = kind.choices;
            return children(
              first.isOnlyChoices !== true
                ? [kind, ...others]
                : choice === undefined
                  ? others
                  : [{ ...kind, run: choice.run }, ...others],
            );
          }}
        </Kinds>
      )}
    </Asked>
  );
}
