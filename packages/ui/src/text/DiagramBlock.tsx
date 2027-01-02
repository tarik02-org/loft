import { CodeXmlIcon, WorkflowIcon } from "lucide-react";
import { useContext, useId } from "react";

import { Button } from "#/base/button.tsx";
import { cn } from "#/base/utils.ts";
import { MediaButton } from "#/media/Media.tsx";
import { useEasedHeight } from "#/motion/useEasedHeight.ts";
import { pictureNamed } from "#/page/pictures.ts";
import { CodeFrame, StartContext, WrapsContext } from "#/text/CodeBlock.tsx";
import type { CodeBlockProps } from "#/text/CodeBlock.tsx";
import { useDiagram } from "#/text/useDiagram.ts";

const NAME = "diagram.svg";
/** One that had to be smaller than this to fit scrolls to the side: its letters could not be read. */
const SMALLEST = 0.7;

export interface DiagramBlockProps extends CodeBlockProps {
  /** Whether nothing more of it comes. Until then there is the source. */
  readonly isWhole: boolean;
  /** Whether it comes while somebody looks, so that they have seen its source. */
  readonly isWritten: boolean;
}

/** A diagram in the place of its source, which a press brings back. */
export function DiagramBlock({ isWhole, isWritten, ...block }: DiagramBlockProps) {
  const { code, start } = block;
  const choices = useContext(WrapsContext);
  const choice = `${useContext(StartContext) + start} source`;
  const wantsSource = choices.has(choice);
  const id = useId();
  const { element, shown } = useDiagram(code, isWhole);
  const picture = shown._tag === "Picture" ? shown : undefined;
  const isDrawn = picture !== undefined && !wantsSource;
  const eased = useEasedHeight(isWritten && picture !== undefined);
  return (
    <CodeFrame
      {...block}
      isCode={!isDrawn}
      note={shown._tag === "Refused" && <span className="truncate">Couldn't draw this diagram</span>}
      action={
        picture !== undefined && (
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={wantsSource ? "Show diagram" : "Show source"}
            onClick={() => {
              choices.toggle(choice);
            }}
          >
            {wantsSource ? <WorkflowIcon className="size-3" /> : <CodeXmlIcon className="size-3" />}
          </Button>
        )
      }
    >
      {(source) => (
        <div ref={eased}>
          <div className="relative" data-covered={isDrawn ? "" : undefined}>
            <div ref={element} className="mx-3" />
            {/* It stays under the diagram, for a search, for who selects it with the text around it, and for who hears the page. */}
            <div
              className={cn(
                isDrawn && "pointer-events-none absolute inset-0 overflow-hidden opacity-0 *:overflow-hidden",
                // What was there from the beginning is not seen as code first, unless the diagram is long in coming.
                shown._tag === "Waiting" && !isWritten && "wait",
              )}
            >
              {source}
            </div>
            {isDrawn && (
              <div className="relative rounded-md in-data-has-mark:ring-2 in-data-has-mark:ring-(--found-now) in-data-has-mark:ring-inset overflow-x-auto overscroll-x-contain px-3 pt-1 pb-3">
                <MediaButton
                  media={{ id, kind: "picture", url: picture.url, name: NAME, says: picture.says }}
                  aria-label={`Open ${picture.says.toLowerCase()}`}
                  className="mx-auto block cursor-zoom-in rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  style={{ width: `max(min(100%, ${picture.width}px), ${picture.width * SMALLEST}px)` }}
                >
                  <img
                    src={picture.url}
                    alt={picture.says}
                    width={picture.width}
                    height={picture.height}
                    className="block h-auto w-full max-w-none"
                    {...pictureNamed(NAME)}
                  />
                </MediaButton>
              </div>
            )}
          </div>
        </div>
      )}
    </CodeFrame>
  );
}
