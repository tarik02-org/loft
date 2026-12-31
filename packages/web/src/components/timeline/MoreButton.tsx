import { RowChevron } from "@loft/ui/LogRow";

/** The arrow of a row that leads somewhere itself. */
export const MoreButton = ({ isOpen, onPress }: { readonly isOpen: boolean; readonly onPress: () => void }) => (
  <button
    type="button"
    aria-label={isOpen ? "Show less" : "Show more"}
    aria-expanded={isOpen}
    className="-me-1 flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-md outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
    onClick={(event) => {
      event.stopPropagation();
      onPress();
    }}
  >
    <RowChevron isOpen={isOpen} />
  </button>
);
