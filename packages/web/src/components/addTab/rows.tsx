import type { Project } from "@loft/domain/Project";
import {
  MenuFilter,
  MenuFilterInput,
  MenuItem,
  MenuItemDetail,
  MenuItemLabel,
  MenuList,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
} from "@loft/ui/menu";
import { Spinner } from "@loft/ui/spinner";
import { Tip } from "@loft/ui/Tip";
import { ChevronRightIcon } from "lucide-react";
import { Fragment, useState } from "react";
import type { ReactNode } from "react";

import { rowsOf } from "#/components/addTab/choices.ts";
import type { Kind, Offered, Row } from "#/components/addTab/choices.ts";
import { Asked } from "#/components/addTab/Asked.tsx";
import type { Source } from "#/components/addTab/Asked.tsx";
import { WIDTH } from "#/components/addTab/looks.ts";

interface RowsProps {
  readonly label: string;
  readonly rows: ReadonlyArray<Row>;
  /** Whether more of them are on their way. */
  readonly isComing: boolean | undefined;
  readonly draw: (row: Row) => ReactNode;
}

export const Rows = ({ label, rows, isComing = false, draw }: RowsProps) => (
  <MenuList aria-label={label} className="max-h-[min(24rem,calc(var(--available-height)-5rem))] overflow-y-auto">
    {rows.map((row) => (
      <Fragment key={row.key}>
        {row.heading !== undefined && (
          <p role="presentation" className="px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground">
            {row.heading}
          </p>
        )}
        {draw(row)}
      </Fragment>
    ))}
    {isComing ? (
      <div role="status" aria-label="Loading more" className="flex h-8 items-center px-2">
        <Spinner tone="muted" />
      </div>
    ) : (
      rows.length === 0 && <p className="px-2 py-6 text-center text-sm text-muted-foreground">No results</p>
    )}
  </MenuList>
);

interface ChoiceRowProps {
  readonly row: Row;
  /** To a page with what is in it. */
  readonly leadsOn?: boolean;
  readonly onChoose: () => void;
}

export function ChoiceRow({ row: { kind, choice }, leadsOn = false, onChoose }: ChoiceRowProps) {
  const { title, detail } = choice ?? kind;
  return (
    <Tip says={title} isBesideList side="right">
      <MenuItem closeOnClick={false} onClick={onChoose} data-page={leadsOn ? kind.id : undefined}>
        {choice?.icon ?? kind.icon}
        <MenuItemLabel className="flex-1">{title}</MenuItemLabel>
        <Detail>{detail}</Detail>
        {leadsOn && <ChevronRightIcon className="-me-0.5 opacity-80" />}
      </MenuItem>
    </Tip>
  );
}

const Detail = ({ children }: { readonly children: string | undefined }) =>
  children !== undefined && <MenuItemDetail className="max-w-32 truncate ps-2 text-xs">{children}</MenuItemDetail>;

/** From how many on they are searched. */
const MANY = 8;

interface BesideRowProps {
  readonly kind: Kind;
  readonly source: Source;
  readonly project: Project;
  readonly onRun: (run: Offered["run"]) => void;
}

/** A kind with what is in it as a menu beside it, once the pointer rests there. */
export function BesideRow({ kind, source, project, onRun }: BesideRowProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const isSearched = source.Choices !== undefined || kind.choices.length > MANY;
  const menu = (
    <MenuSub open={isOpen} onOpenChange={setIsOpen}>
      <MenuSubTrigger
        className="[&>svg:last-child]:ms-0"
        onClick={() => {
          if (kind.isList === true) {
            setIsOpen(true);
          } else {
            onRun(kind.run);
          }
        }}
      >
        {kind.icon}
        <MenuItemLabel className="flex-1">{kind.title}</MenuItemLabel>
        <Detail>{kind.detail}</Detail>
      </MenuSubTrigger>
      <MenuSubPopup className={WIDTH}>
        <Asked source={source} project={project} query={query} isWanted>
          {(asked) => {
            const rows = (
              <Rows
                label={kind.title}
                isComing={asked.isComing}
                rows={rowsOf([asked], asked.id, query)}
                draw={(row) => (
                  <ChoiceRow
                    row={row}
                    onChoose={() => {
                      onRun((row.choice ?? row.kind).run);
                    }}
                  />
                )}
              />
            );
            return isSearched ? (
              <>
                <MenuFilterInput aria-label={`Search: ${kind.title}`} placeholder="Search" />
                {rows}
              </>
            ) : (
              rows
            );
          }}
        </Asked>
      </MenuSubPopup>
    </MenuSub>
  );
  return isSearched ? (
    <MenuFilter filter={null} autoHighlight="always" value={query} onValueChange={setQuery}>
      {menu}
    </MenuFilter>
  ) : (
    menu
  );
}
