import { useStart } from "@loft/plugin/client/start";
import { useTabs } from "@loft/plugin/client/Tabs";
import type { Markdown } from "@loft/ui/Markdown";
import { createContext, useContext } from "react";
import type { ComponentProps, ReactNode } from "react";

import type { RepositoryRef } from "../contract/Forge.ts";
import { useOfHost } from "../client/pictures.ts";
import { PICTURE_TAB } from "../client/tabs.ts";

type Pictures = ComponentProps<typeof Markdown>["pictures"];
const PicturesContext = createContext<Pictures>(undefined);

/** Around texts about something in a repository: the pictures in them that its host shows only to who is signed in. */
export function PicturesOf({ of, children }: { readonly of: RepositoryRef; readonly children: ReactNode }) {
  const { accountId, repository } = of;
  const known = useOfHost(of);
  const tabs = useTabs();
  const start = useStart();
  return (
    <PicturesContext
      value={{
        ...known,
        openTab: ({ page, name }) => {
          start(tabs.open(PICTURE_TAB.at({ accountId, repository, address: page, name })));
        },
      }}
    >
      {children}
    </PicturesContext>
  );
}

const NONE = () => false;
/** The pictures of the host in a text here, and whether an address is of one. */
export function usePictures(): { readonly pictures: Pictures; readonly isOfHost: (address: string) => boolean } {
  const pictures = useContext(PicturesContext);
  return {
    pictures,
    isOfHost: pictures === undefined ? NONE : (address: string) => pictures.picture(address) !== undefined,
  };
}
