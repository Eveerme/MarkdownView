import { SearchIcon } from "lucide-react";
import { useRef } from "react";

import type {
  MarkdownFolder,
  RecentFile,
} from "@markdownview/desktop-contract";
import {
  AutocompleteEmpty,
  AutocompleteInput,
  AutocompleteItem,
  AutocompleteList,
  AutocompleteRoot,
} from "@markdownview/ui/components/autocomplete";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@markdownview/ui/components/dialog";

import type { DocumentTab } from "#src/lib/use-workspace.ts";

interface QuickOpenProps {
  palette: "files" | "commands";
  commands: { name: string; location: string; run: () => void }[];
  folders: MarkdownFolder[];
  onClose: () => void;
  onOpen: (path: string) => void;
  onSwitch: (id: string) => void;
  recent: RecentFile[];
  tabs: DocumentTab[];
}

interface Result {
  name: string;
  location: string;
  target: { id: string } | { path: string } | { run: () => void };
}

const collectFiles = ({ tabs, recent, folders }: QuickOpenProps) => {
  const files = new Map<string, Result>();

  for (const tab of tabs) {
    files.set(tab.path ?? tab.id, {
      name: tab.name,
      location: tab.path ?? "未保存",
      target: { id: tab.id },
    });
  }

  for (const file of recent) {
    if (!files.has(file.path)) {
      files.set(file.path, {
        name: file.name,
        location: file.path,
        target: { path: file.path },
      });
    }
  }

  for (const folder of folders) {
    for (const file of folder.files) {
      if (!files.has(file.path)) {
        files.set(file.path, {
          name: file.name,
          location: `${folder.name}/${file.relativePath}`,
          target: { path: file.path },
        });
      }
    }
  }

  return [...files.values()];
};

export const QuickOpen = (props: QuickOpenProps) => {
  const { onClose, onOpen, onSwitch } = props;
  const input = useRef<HTMLInputElement>(null);

  const commands = props.palette === "commands";
  const title = commands ? "命令面板" : "快速打开";

  const files: Result[] = commands
    ? props.commands.map(({ name, location, run }) => ({
        name,
        location,
        target: { run },
      }))
    : collectFiles(props);

  const emptyFiles = files.length === 0 ? "暂无可打开的文件" : "没有匹配的文件";

  const resultKey = ({ target, name }: Result) => {
    if ("id" in target) {
      return target.id;
    }

    return "path" in target ? target.path : name;
  };

  const choose = ({ target }: Result) => {
    onClose();

    if ("run" in target) {
      target.run();
    } else if ("id" in target) {
      onSwitch(target.id);
    } else {
      onOpen(target.path);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
    >
      <DialogContent initialFocus={input} className="sm:max-w-lg">
        <DialogTitle className="sr-only">{title}</DialogTitle>
        <AutocompleteRoot
          autoHighlight="always"
          inline
          items={files}
          itemToStringValue={(file) => `${file.name} ${file.location}`}
          open
        >
          <div className="flex items-center gap-2 border-b pr-8 pb-3">
            <SearchIcon className="text-muted-foreground size-4" />
            <AutocompleteInput
              aria-label={title}
              placeholder={commands ? "搜索命令…" : "输入文件名或路径…"}
              ref={input}
            />
          </div>
          <AutocompleteEmpty>
            {commands ? "没有匹配的命令" : emptyFiles}
          </AutocompleteEmpty>
          <AutocompleteList aria-label={commands ? "命令" : "文件"}>
            {(file: Result) => (
              <AutocompleteItem
                key={resultKey(file)}
                onClick={() => {
                  choose(file);
                }}
                title={file.location}
                value={file}
              >
                <span className="truncate font-medium">{file.name}</span>
                <span
                  className="text-muted-foreground truncate text-left text-xs"
                  dir="rtl"
                >
                  <bdi>{file.location}</bdi>
                </span>
              </AutocompleteItem>
            )}
          </AutocompleteList>
        </AutocompleteRoot>
      </DialogContent>
    </Dialog>
  );
};
