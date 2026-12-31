import { ANOTHER_THREAD } from "@loft/client/choosing/levelNow";
import { useTitlesOf } from "@loft/client/queries/broughtThreads";
import { showHidden } from "@loft/domain/hiddenText";
import { isLeave } from "@loft/domain/Request";
import type { Ask } from "@loft/domain/Request";
import { Link } from "@tanstack/react-router";
import { Fragment } from "react";

/** That only the levels of other threads have it asked, where that is so: this one may do it by itself. */
export function AskedBecause({ ask }: { readonly ask: Ask }) {
  const because = (isLeave(ask) ? ask.asked?.because : undefined) ?? [];
  const titles = useTitlesOf(because.map(({ threadId }) => threadId));
  return (
    because.length > 0 && (
      <p className="wrap-anywhere">
        Asked because{" "}
        {because.map(({ threadId, level }, index) => {
          const title = titles[index];
          return (
            <Fragment key={`${threadId} ${level}`}>
              {index > 0 && " and "}
              {title === undefined || threadId === null ? (
                ANOTHER_THREAD
              ) : (
                <Link
                  to="/threads/$threadId"
                  params={{ threadId }}
                  search={{}}
                  className="rounded-sm font-medium underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {showHidden(title)}
                </Link>
              )}{" "}
              has {level}
            </Fragment>
          );
        })}
        .
      </p>
    )
  );
}
