import { unheard } from "@loft/utils/answering";
import { vendorOf } from "@loft/domain/Model";
import type { ModelId } from "@loft/domain/Model";
import type { OwnModel, Provider, ProviderModel } from "@loft/domain/Provider";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { Fold } from "@loft/ui/Fold";
import { ShownMark, ShownThing } from "@loft/ui/ShownThing";
import { Tip } from "@loft/ui/Tip";
import { Button } from "@loft/ui/button";
import { Input } from "@loft/ui/input";
import { Problem } from "@loft/ui/notes";
import { ListFilter, SettingsSection } from "@loft/ui/settingsLayout";
import { SearchedContext, findingOf, useIsSearched } from "@loft/ui/settingsSearch";
import { useLeave, useUnsaved } from "@loft/ui/unsaved";
import { Switch } from "@loft/ui/switch";
import { cn } from "@loft/ui/utils";
import * as SearchWords from "@loft/utils/SearchWords";
import { PencilIcon, PlusIcon, XIcon } from "lucide-react";
import { useContext, useState } from "react";

import { MakerMark } from "@loft/ui/MakerMark";
import { ModelEditor } from "#/components/settings/providers/ModelEditor.tsx";
import { PROTOCOLS, modelSummary, nameOf } from "@loft/client/models/providerModels";
import { useAddModel, useRemoveModel, useSaveModels } from "@loft/client/queries/models";

/** More are found by a word. */
const MOST = 100;
/** So many are among what a search of the settings has found, as other things wait below. */
const MOST_FOUND = 12;

interface ModelListProps {
  readonly provider: Provider;
  /** What links to a model have. */
  readonly keyOf: (model: string) => ModelId;
}

const textOf = (model: ProviderModel) => `${nameOf(model)} ${model.id}`;

const ADD_BY_NAME = "Add by name";

/** The models of a provider: which are offered, and what is known of them. */
export function ModelList({ provider, keyOf }: ModelListProps) {
  const { name, models } = provider;
  const save = useSaveModels(name);
  const add = useAddModel(name);
  const [filter, setFilter] = useState("");
  const [typing, setTyping] = useState<string>();

  const words = SearchWords.of(filter);
  const { id: cameFor } = useContext(ShownThing);
  const listed = models.filter((model) => SearchWords.areIn(textOf(model), words));
  // One that somebody came for is there whatever is searched, and however many there are.
  const found = [
    ...models.filter((model) => keyOf(model.id) === cameFor && !listed.slice(0, MOST).includes(model)),
    ...listed.filter((model, index) => keyOf(model.id) !== cameFor || index < MOST),
  ];
  const areOffered = listed.every(({ isOffered }) => isOffered);
  const offered = models.filter(({ isOffered }) => isOffered).length;
  const error = save.error ?? add.error;
  const typed = typing?.trim() ?? "";
  /** Answers whether it was added. */
  const addTyped = (): Promise<boolean> =>
    typed === ""
      ? Promise.resolve(false)
      : add.mutateAsync(typed).then(
          () => {
            setTyping(undefined);
            setFilter("");
            return true;
          },
          () => false,
        );
  useUnsaved(typed !== "", {
    name: ADD_BY_NAME,
    isUnsaved: () => !add.isPending,
    canBeSaved: () => true,
    save: addTyped,
    discard: () => {
      setTyping(undefined);
    },
  });
  const turnAll = (isOffered: boolean) => {
    save.mutate(
      listed.map(({ id, own }) => ({ id, own: { ...own, isOffered } })),
      { failed: SHOWN_HERE },
    );
  };

  return (
    <div className="px-3 py-3 sm:px-4">
      <div className="flex flex-wrap items-center gap-2">
        <ListFilter label="Search models" value={filter} onChange={setFilter} />
        <span className="text-xs text-muted-foreground tabular-nums">
          {offered} of {models.length} offered
        </span>
        <span className="ms-auto flex gap-1">
          <Button
            size="xs"
            variant="ghost-muted"
            disabled={save.isPending || listed.length === 0}
            onClick={() => {
              turnAll(!areOffered);
            }}
          >
            {areOffered ? "Hide" : "Offer"} {words.length === 0 ? "all" : "these"}
          </Button>
          <Button
            size="xs"
            variant="ghost-muted"
            onClick={() => {
              setTyping(typing ?? "");
            }}
          >
            <PlusIcon />
            {ADD_BY_NAME}
          </Button>
        </span>
      </div>
      <Fold open={typing !== undefined}>
        {typing !== undefined && (
          <form
            className="mt-2 flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              event.stopPropagation();
              unheard(addTyped());
            }}
          >
            <Input
              size="sm"
              autoFocus
              aria-label="The provider's name for the model"
              placeholder="The provider's name for the model"
              value={typing}
              onChange={(event) => {
                setTyping(event.currentTarget.value);
              }}
            />
            <Button size="sm" type="submit" variant="outline" disabled={add.isPending}>
              Add
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setTyping(undefined);
              }}
            >
              Cancel
            </Button>
          </form>
        )}
      </Fold>
      <Problem error={error} />
      <div className="-mx-2 mt-2">
        {found.length === 0 && (
          <p className="px-2 py-4 text-center text-xs text-muted-foreground">
            {models.length === 0 ? "This provider lists no models. Add the ones you want by name." : "No results"}
          </p>
        )}
        <ModelRows provider={provider} keyOf={keyOf} models={found.slice(0, MOST)} />
        {found.length > MOST && (
          <p className="px-2 pt-2 text-xs text-muted-foreground">{found.length - MOST} more. Search to find them.</p>
        )}
      </div>
    </div>
  );
}

interface ModelRowsProps extends ModelListProps {
  readonly models: ReadonlyArray<ProviderModel>;
}

function ModelRows({ provider: { name }, keyOf, models }: ModelRowsProps) {
  const isSearched = useIsSearched();
  const save = useSaveModels(name);
  const offer = useSaveModels(name);
  const remove = useRemoveModel(name);
  const [editing, setEditing] = useState<string>();
  const { error } = remove;
  const leave = useLeave();
  return (
    <>
      <Problem error={error} />
      {models.map((model) => (
        <div
          key={model.id}
          data-setting={keyOf(model.id)}
          data-found={isSearched ? "" : undefined}
          data-find=""
          className="relative rounded-md"
        >
          <ShownMark id={keyOf(model.id)} />
          <ModelRow
            vendor={vendorOf({ id: keyOf(model.id) })}
            model={model}
            isEditing={editing === model.id}
            onEdit={() => {
              leave(() => {
                setEditing(editing === model.id ? undefined : model.id);
              });
            }}
            onOffer={(isOffered) => {
              offer.mutate([{ id: model.id, own: { ...model.own, isOffered } }], {
                failed: `Couldn't ${isOffered ? "offer" : "hide"} ${nameOf(model)}`,
              });
            }}
            onRemove={
              model.isTyped
                ? () => {
                    remove.mutate(model.id, { failed: SHOWN_HERE });
                  }
                : undefined
            }
          />
          <Fold open={editing === model.id}>
            <ModelEditor
              model={model}
              isSaving={save.isPending}
              // One that was not saved before it says so itself.
              error={save.variables?.some(({ id }) => id === model.id) === true ? save.error?.message : undefined}
              onCancel={() => {
                setEditing(undefined);
              }}
              onSave={(said) => {
                const { isOffered } = model.own;
                const own: OwnModel = { ...said, ...(isOffered === undefined ? {} : { isOffered }) };
                return save.mutateAsync([{ id: model.id, own }]).then(
                  () => {
                    setEditing(undefined);
                    return true;
                  },
                  () => false,
                );
              }}
            />
          </Fold>
        </div>
      ))}
    </>
  );
}

interface FoundModelsProps extends ModelListProps {
  readonly onOpen: () => void;
}

/** Those that a search of the settings has found, or nothing. */
export function FoundModels({ provider, keyOf, onOpen }: FoundModelsProps) {
  const searched = useContext(SearchedContext);
  if (searched === undefined) {
    return null;
  }
  const { name, models } = provider;
  const around = `${searched.around}\n${name}`;
  const found = models.filter((model) => findingOf({ ...searched, around }, textOf(model)) === "found");
  const more = found.length - MOST_FOUND;
  return (
    found.length > 0 && (
      <SettingsSection id={keyOf("")} title={`Models of ${name}`}>
        <div className="p-1 sm:px-2">
          <ModelRows provider={provider} keyOf={keyOf} models={found.slice(0, MOST_FOUND)} />
          {more > 0 && (
            <div data-found={more}>
              <Button size="xs" variant="ghost-muted" className="w-full" onClick={onOpen}>
                {more} more of {name}
              </Button>
            </div>
          )}
        </div>
      </SettingsSection>
    )
  );
}

interface ModelRowProps {
  readonly vendor: string;
  readonly model: ProviderModel;
  readonly isEditing: boolean;
  readonly onEdit: () => void;
  readonly onOffer: (isOffered: boolean) => void;
  /** Of one that a person typed in. */
  readonly onRemove: (() => void) | undefined;
}

function ModelRow({ vendor, model, isEditing, onEdit, onOffer, onRemove }: ModelRowProps) {
  const name = nameOf(model);
  const protocol = PROTOCOLS[model.own.protocol ?? model.usual.protocol];
  const isChanged = Object.keys(model.own).some((field) => field !== "isOffered");
  return (
    <div
      className={cn(
        "flex min-h-8 items-center gap-2 rounded-md px-2 py-1 hover:bg-muted/30",
        !model.isOffered && "text-muted-foreground",
      )}
    >
      <span
        className={cn(
          "flex min-w-0 flex-1 items-baseline gap-2",
          !model.isOffered && model.isBroken !== true && "opacity-60",
        )}
      >
        <MakerMark vendor={vendor} className="size-3.5 self-center" />
        <Tip says={model.id} whenCut>
          <span className="max-w-full shrink-0 truncate text-xs">{name}</span>
        </Tip>
        {name !== model.id && <code className="truncate font-mono text-2xs text-faint-foreground">{model.id}</code>}
        {model.isBroken === true && (
          <Tip says="This model's settings can't be read, so it isn't offered. Turn it on or edit it to save them again.">
            <span className="shrink-0 text-2xs text-error-foreground">unreadable</span>
          </Tip>
        )}
        {(model.isTyped || isChanged) && (
          <span className="shrink-0 text-2xs text-faint-foreground">{model.isTyped ? "added" : "changed"}</span>
        )}
      </span>
      <Tip
        says={`${protocol}. Context window, longest answer, and price per million tokens in and out. A plus means that a large context costs more`}
      >
        <span className="hidden shrink-0 text-2xs text-faint-foreground tabular-nums sm:inline">
          {modelSummary(model)}
        </span>
      </Tip>
      {onRemove !== undefined && (
        <Button size="icon-micro" variant="ghost-muted" aria-label={`Remove ${name}`} onClick={onRemove}>
          <XIcon className="size-3" />
        </Button>
      )}
      <Button
        size="icon-micro"
        variant="ghost-muted"
        aria-label={`Change ${name}`}
        aria-expanded={isEditing}
        onClick={onEdit}
      >
        <PencilIcon className="size-3" />
      </Button>
      <Switch size="sm" aria-label={`Offer ${name}`} checked={model.isOffered} onCheckedChange={onOffer} />
    </div>
  );
}
