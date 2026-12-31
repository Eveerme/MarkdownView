import { Autocomplete } from "@base-ui/react/autocomplete";
import type { ComponentProps } from "react";

const AutocompleteInput = (
  props: ComponentProps<typeof Autocomplete.Input>
) => <Autocomplete.Input className="min-w-0 flex-1 outline-none" {...props} />;

const AutocompleteList = (props: ComponentProps<typeof Autocomplete.List>) => (
  <Autocomplete.List
    className="subtle-scrollbar max-h-[45vh] overflow-y-auto"
    {...props}
  />
);

const AutocompleteEmpty = (
  props: ComponentProps<typeof Autocomplete.Empty>
) => (
  <Autocomplete.Empty
    className="text-muted-foreground text-center empty:hidden"
    {...props}
  />
);

const AutocompleteItem = (props: ComponentProps<typeof Autocomplete.Item>) => (
  <Autocomplete.Item
    className="data-highlighted:bg-accent grid cursor-pointer gap-0.5 rounded-md px-3 py-2"
    {...props}
  />
);

const AutocompleteRoot = Autocomplete.Root;

export {
  AutocompleteEmpty,
  AutocompleteInput,
  AutocompleteItem,
  AutocompleteList,
  AutocompleteRoot,
};
