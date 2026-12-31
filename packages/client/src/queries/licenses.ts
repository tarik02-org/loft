import type { Listed } from "@loft/domain/Licenses";
import { ask } from "@loft/plugin/host/ask";
import { useQuery } from "@tanstack/react-query";

import { KEYS } from "#/connection/keys.ts";
import { loft } from "#/connection/rpc.ts";

/** The text of Loft's own, and what others made that comes along with it. */
export const useLicenses = () =>
  useQuery({ queryKey: [...KEYS.licenses, "list"], queryFn: () => ask(loft["licenses.list"]()), gcTime: 0 });

/** All that one of them says of its terms. */
export const useLicense = ({ name, version }: Listed) =>
  useQuery({
    queryKey: [...KEYS.licenses, name, version],
    queryFn: () => ask(loft["licenses.read"]({ name, version })),
    gcTime: 0,
  });
