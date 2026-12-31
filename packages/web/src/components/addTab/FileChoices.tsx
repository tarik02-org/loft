import type { FileAddress } from "@loft/domain/FilePlace";
import { ATTACHMENTS } from "@loft/domain/WorkspaceFile";
import type { Choice, ChoicesProps } from "@loft/plugin/web/Choice";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Effect from "effect/Effect";
import { FileIcon } from "lucide-react";

import { ICON } from "#/components/addTab/looks.ts";
import { ChangesIn } from "#/components/plugins/ChangesIn.tsx";
import { usePlaces } from "@loft/client/files/usePlaces";
import { sharedFiles } from "@loft/client/files/filePlaces";
import type { Place } from "@loft/client/files/filePlaces";
import { useFoundFiles } from "@loft/client/queries/environmentFiles";
import { useWorkspaceFiles } from "@loft/client/queries/files";
import { useAttached } from "@loft/client/queries/together";
import { useSettledDown } from "@loft/ui/useSettledDown";

/** Those that are offered before anything is typed. */
const RECENT = 8;

/**
 * Files of the project's folders by their names, and those that it keeps on the server. Environments are asked only
 * when somebody wants them.
 */
export const makeFileChoices = (show: { readonly all: () => void; readonly one: (address: FileAddress) => void }) => {
  const choiceOf = (place: Place, path: string, full: string, said: Pick<Choice, "group" | "words" | "isMore">) => ({
    id: `${place.key}/${path}`,
    title: PosixPath.name(path),
    detail: path.includes("/") ? PosixPath.parent(path) : "",
    icon: <FileIcon className={ICON} />,
    ...said,
    run: Effect.sync(() => {
      show.one({ place: place.at, path: full });
    }),
  });
  return function FileChoices({ project, query, isWanted, children }: ChoicesProps) {
    const attached = useAttached(project.environmentIds);
    const { data, isPending } = useWorkspaceFiles(project.id, isWanted);
    const { places, isKnown } = usePlaces(project);
    const searched = places.flatMap((place) =>
      place.at?._tag === "Repository" && attached.some(({ id, canBeAsked }) => id === place.environmentId && canBeAsked)
        ? [{ place, at: place.at }]
        : [],
    );
    const asked = useSettledDown(query.trim());
    const found = useFoundFiles(
      project.id,
      searched.map(({ at }) => at),
      isWanted ? asked : "",
    );
    const changed = searched.flatMap(({ place }) =>
      place.own?.isRepository === true ? [{ place, id: place.own.id }] : [],
    );
    const shared = [...sharedFiles(data ?? [])]
      .filter(([, { kind, path }]) => kind === "file" && !path.startsWith(`${ATTACHMENTS}/`))
      .toSorted(([, one], [, other]) => other.modifiedAt - one.modifiedAt);
    const isAsked = asked !== "" && query.trim() !== "";
    return (
      <ChangesIn folderIds={changed.map(({ id }) => id)} isWanted={isWanted && asked === ""}>
        {(changes) => {
          const isLooking = isAsked
            ? found.some((answer) => answer.isFetching || answer.data?.isWhole === false)
            : changes.some((answer) => answer.isFetching && answer.data === undefined);
          return children(
            [
              { id: "all", title: "All files", isAll: true, run: Effect.sync(show.all) },
              ...(isAsked
                ? searched.flatMap(({ place }, index) =>
                    (found[index]?.data?.paths ?? []).map((path) =>
                      // It was found there by what is typed, which need not be in its name as it is.
                      choiceOf(place, path, path, { group: place.label, words: query }),
                    ),
                  )
                : changed.flatMap(({ place }, index) =>
                    (changes[index]?.data?.files ?? [])
                      .filter(({ kind }) => kind !== "Deleted")
                      .map(({ path }, at) =>
                        choiceOf(place, path, path, { group: `Changed in ${place.label}`, isMore: at >= RECENT }),
                      ),
                  )),
              ...places
                .filter(({ at }) => at === null)
                .flatMap((place) =>
                  shared.map(([path, file], index) =>
                    choiceOf(place, path, file.path, { group: place.label, isMore: index >= RECENT }),
                  ),
                ),
            ],
            // Also before they are asked for, or the arrow would go as soon as there turn out to be none.
            !isWanted || isPending || !isKnown || asked !== query.trim() || isLooking,
          );
        }}
      </ChangesIn>
    );
  };
};
