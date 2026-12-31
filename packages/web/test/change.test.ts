import { QueryClient, QueryClientProvider, QueryObserver } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vite-plus/test";

import { useChange } from "@loft/client/queries/change";
import { KEYS } from "@loft/client/connection/keys";

it("ends once the lists that it names are read again, and reads no others", async () => {
  const cache = new QueryClient();
  let zones: ReadonlyArray<string> = ["Work"];
  const asked: Array<string> = [];
  // Somebody looks at both.
  const looks = [KEYS.zones, KEYS.projects].map((queryKey) => {
    const observer = new QueryObserver(cache, {
      queryKey,
      queryFn: () => {
        asked.push(queryKey[0]);
        return Promise.resolve(zones);
      },
    });
    return observer.subscribe(() => undefined);
  });
  await Promise.all([KEYS.zones, KEYS.projects].map((queryKey) => cache.refetchQueries({ queryKey })));
  asked.length = 0;

  const changes: Array<(name: string) => Promise<void>> = [];
  const Adding = () => {
    const add = useChange(
      (name: string) => {
        zones = [...zones, name];
        return Promise.resolve();
      },
      { reads: [KEYS.zones] },
    );
    changes.push(add.mutateAsync);
    return null;
  };
  renderToStaticMarkup(createElement(QueryClientProvider, { client: cache }, createElement(Adding)));
  await changes[0]?.("Home");

  expect(cache.getQueryData(KEYS.zones)).toEqual(["Work", "Home"]);
  expect(asked).toEqual(["zones"]);
  for (const stop of looks) {
    stop();
  }
});
