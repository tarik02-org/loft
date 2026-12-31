import { useToolWords } from "@loft/client/queries/toolWords";
import { WORDS } from "@loft/domain/accessWords";
import type { Category } from "@loft/domain/Category";
import { showHidden } from "@loft/domain/hiddenText";
import { BASICS, wordOf } from "@loft/domain/Permission";
import { ToolWord } from "@loft/domain/ToolWords";
import { Badge } from "@loft/ui/badge";
import { OneOf } from "@loft/ui/fields";
import { Problem } from "@loft/ui/notes";
import { Popover, PopoverPopup, PopoverTrigger } from "@loft/ui/popover";
import { Select } from "@loft/ui/select";
import { useState } from "react";

import { Foldable } from "#/components/kit/Foldable.tsx";

const CATEGORIES = [
  { id: "read", title: "Reads", name: "Reading" },
  { id: "write", title: "Writes", name: "Writing" },
  { id: "dangerous", title: "Dangerous", name: "Dangerous" },
] as const satisfies ReadonlyArray<{ readonly id: Category; readonly title: string; readonly name: string }>;
const nameOf = (category: Category) => CATEGORIES.find(({ id }) => id === category)?.name.toLowerCase() ?? category;

const AS_ITS_CATEGORY = "category";
const CHOICES = [
  { id: AS_ITS_CATEGORY, name: "Same as its category" },
  ...ToolWord.literals.map((id) => ({ id, name: WORDS[id] })),
] as const;

/** One tool, as who offers it says. */
interface ShownTool {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly category: Category;
  readonly isDangerousByName: boolean;
}

interface ToolsOfSetProps {
  readonly set: string;
  /** Who offers them. */
  readonly by: "server" | "plugin";
  readonly tools: ReadonlyArray<ShownTool>;
}

/** The tools of a server or a plugin by what they do, with what agents may do with them. */
export function ToolsOfSet({ set, by, tools }: ToolsOfSetProps) {
  const { words, isKnown, say, problem } = useToolWords(set);
  /** The one that is open stays where it was, whatever is said of it meanwhile. */
  const [open, setOpen] = useState<{ readonly name: string; readonly category: Category }>();
  const categoryOf = ({ name, category }: ShownTool) => words.tools[name]?.category ?? category;
  return (
    <div className="grid gap-4 text-sm">
      {CATEGORIES.map(({ id, title }) => {
        const those = tools.filter((tool) => (open?.name === tool.name ? open.category : categoryOf(tool)) === id);
        const itself = wordOf([{ _tag: "Tools", category: id }], [[BASICS]])?.word;
        return (
          those.length > 0 && (
            <section key={id} aria-label={title} className="grid gap-1.5">
              <div className="flex items-center justify-between gap-3">
                <h3 className="font-medium">
                  {title} <span className="font-normal text-muted-foreground">{those.length}</span>
                </h3>
                <Select
                  aria-label={title}
                  className="w-32"
                  disabled={!isKnown}
                  value={words.categories[id] ?? (itself === "ask" ? "ask" : "allow")}
                  options={ToolWord.literals.map((word) => [word, WORDS[word]] as const)}
                  onChange={(word) => {
                    say({ _tag: "Category", category: id, word: word === itself ? null : word });
                  }}
                />
              </div>
              <ul className="divide-y divide-border/50 rounded-lg border">
                {those.map((tool) => {
                  const { name, description, category, isDangerousByName } = tool;
                  const own = words.tools[name];
                  return (
                    <li key={name}>
                      <Popover
                        open={open?.name === name}
                        onOpenChange={(next) => {
                          setOpen(next ? { name, category: categoryOf(tool) } : undefined);
                        }}
                      >
                        <PopoverTrigger
                          disabled={!isKnown}
                          className="flex min-h-9 w-full cursor-pointer items-center gap-2 px-3 py-1.5 text-start outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset max-md:min-h-11"
                        >
                          <span className="min-w-0 truncate">{showHidden(tool.title)}</span>
                          {tool.title !== name && (
                            <span className="min-w-0 truncate font-mono text-xs text-muted-foreground">
                              {showHidden(name)}
                            </span>
                          )}
                          <span className="ms-auto flex shrink-0 items-center gap-2">
                            {own?.category !== undefined && own.category !== category ? (
                              <span className="text-xs text-muted-foreground">
                                {nameOf(category)} according to its {isDangerousByName ? "name" : by}
                              </span>
                            ) : (
                              isDangerousByName && (
                                <span className="text-xs text-muted-foreground">Judged by its name</span>
                              )
                            )}
                            {own?.word !== undefined && (
                              <Badge variant={own.word === "never" ? "error" : "secondary"}>{WORDS[own.word]}</Badge>
                            )}
                          </span>
                        </PopoverTrigger>
                        <PopoverPopup side="bottom" align="end" width="md">
                          <div className="grid gap-4 text-sm">
                            {description !== "" && (
                              <Foldable
                                className="text-xs wrap-anywhere whitespace-pre-wrap text-muted-foreground"
                                folded="4lh"
                              >
                                {showHidden(description)}
                              </Foldable>
                            )}
                            <OneOf
                              label="Category"
                              options={CATEGORIES}
                              value={categoryOf(tool)}
                              onChange={(next) => {
                                say({ _tag: "Tool", tool: name, category: next === category ? null : next });
                              }}
                            />
                            <OneOf
                              label="Permission"
                              options={CHOICES}
                              value={own?.word ?? AS_ITS_CATEGORY}
                              onChange={(next) => {
                                say({ _tag: "Tool", tool: name, word: next === AS_ITS_CATEGORY ? null : next });
                              }}
                            />
                          </div>
                        </PopoverPopup>
                      </Popover>
                    </li>
                  );
                })}
              </ul>
            </section>
          )
        );
      })}
      <Problem error={problem} />
    </div>
  );
}
