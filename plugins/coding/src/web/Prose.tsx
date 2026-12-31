import { useViewSet } from "@loft/plugin/client/view";
import { Markdown } from "@loft/ui/Markdown";
import { within } from "@loft/ui/kept";

import { usePictures } from "./PicturesOf.tsx";
import { readable } from "../client/words.ts";

/** `of` is what the text is of, and tells its blocks of code from those of others. */
export function Prose({ of, text }: { readonly of: string; readonly text: string }) {
  const wraps = useViewSet("wraps");
  const { pictures, isOfHost } = usePictures();
  return <Markdown text={readable(text, isOfHost)} lineBreaks pictures={pictures} wraps={within(wraps, of)} />;
}
