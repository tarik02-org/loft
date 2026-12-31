import { holds } from "./testing/holds.ts";
import { voidOfPromises } from "./voidOfPromises.ts";

const PAGE = "packages/web/src/components/a.tsx";

holds("void-of-promises", voidOfPromises, {
  taken: [
    [PAGE, 'void navigate({ to: "/" });'],
    [PAGE, "void cache.invalidateQueries({ queryKey });"],
    [PAGE, "void list?.refetch();"],
    [PAGE, "const again = () => void refetch();"],
    [PAGE, "void load().then(show, tell);"],
    [PAGE, "unheard(save());"],
    [PAGE, "const nothing = void 0;"],
    ["packages/web/src/a.test.ts", "void save();"],
    ["packages/server/src/a.ts", "void save();"],
  ],
  refused: [
    [PAGE, "void save();"],
    [PAGE, "void watch;"],
    [PAGE, "void store.open(id);"],
    [PAGE, 'void (isThread ? navigate({ to: "/" }) : open(id));'],
    ["packages/ui/src/a.ts", "const go = () => void send();"],
    ["plugins/chat/src/client/a.ts", "void send();"],
  ],
});
