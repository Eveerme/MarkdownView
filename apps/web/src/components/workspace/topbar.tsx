import {
  Columns2Icon,
  BookOpenIcon,
  ChevronDownIcon,
  EllipsisIcon,
  MoonIcon,
  SunIcon,
  LibraryIcon,
  FileCodeIcon,
  FilePlusIcon,
  FolderOpenIcon,
  FolderPlusIcon,
  PanelLeftCloseIcon,
  PencilIcon,
  PlusIcon,
  SaveAllIcon,
  SaveIcon,
  SearchIcon,
} from "lucide-react";
import { useTheme } from "next-themes";

import type { ExportFormat } from "@markdownview/desktop-contract";
import { Button } from "@markdownview/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@markdownview/ui/components/dropdown-menu";

import { AboutDialog } from "#src/components/about-dialog.tsx";
import { SettingsDialog } from "#src/components/workspace/settings-dialog.tsx";
import type { DocumentTab, ViewMode } from "#src/lib/use-workspace.ts";

import { WindowControls } from "./window-controls.tsx";

const modes = [
  { icon: BookOpenIcon, label: "阅读", value: "preview" },
  { icon: PencilIcon, label: "写作", value: "edit" },
  { icon: Columns2Icon, label: "分屏", value: "split" },
] as const;

interface TopbarProps {
  dirty: boolean;
  fileName: string | null;
  isDesktop: boolean;
  mode: ViewMode;
  onExport: (format: ExportFormat) => void;
  onModeChange: (mode: ViewMode) => void;
  onNew: () => void;
  onOpenFile: () => void;
  onOpenFolder: () => void;
  onQuickOpen: () => void;
  onSave: () => void;
  onSaveAs: () => void;
  onToggleSidebar: () => void;
  tabs: DocumentTab[];
  activeId: string | null;
  onSwitch: (id: string) => void;
  onClose: (id: string) => void;
  onToggleTabs: () => void;
  showTabs: boolean;
  onCommands: () => void;
  sidebarOpen: boolean;
}

export const Topbar = ({
  dirty,
  fileName,
  isDesktop,
  mode,
  onExport,
  onModeChange,
  onNew,
  onOpenFile,
  onOpenFolder,
  onQuickOpen,
  onSave,
  onSaveAs,
  onToggleSidebar,
  tabs,
  activeId,
  onSwitch,
  onClose,
  onToggleTabs,
  showTabs,
  onCommands,
  sidebarOpen,
}: TopbarProps) => {
  const hasDocument = fileName !== null;
  const { resolvedTheme, setTheme } = useTheme();
  const dark = resolvedTheme === "dark" || resolvedTheme === "midnight";

  return (
    <header className="app-titlebar app-topbar" data-tauri-drag-region>
      <div className="topbar-context" data-tauri-drag-region>
        {isDesktop ? (
          <Button
            aria-label={sidebarOpen ? "收起侧边栏" : "展开侧边栏"}
            onClick={onToggleSidebar}
            size="sm"
            title="文档中心"
            variant="ghost"
          >
            {sidebarOpen ? <PanelLeftCloseIcon /> : <LibraryIcon />}
            <span className="hidden md:inline">文档</span>
          </Button>
        ) : null}
        {hasDocument ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  aria-label="切换文档"
                  className="min-w-0"
                  size="sm"
                  variant="ghost"
                />
              }
            >
              <span className="truncate">{fileName}</span>
              <ChevronDownIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-64">
              <DropdownMenuItem onClick={onToggleTabs}>
                {showTabs ? "隐藏标签栏" : "显示标签栏"}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={onNew}>
                新建文档<DropdownMenuShortcut>Ctrl+N</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => {
                  if (activeId !== null) {
                    onClose(activeId);
                  }
                }}
              >
                关闭当前文档<DropdownMenuShortcut>Ctrl+W</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              {tabs.map((tab) => (
                <DropdownMenuItem
                  key={tab.id}
                  title={tab.path ?? tab.name}
                  onClick={() => {
                    onSwitch(tab.id);
                  }}
                >
                  <span className="truncate">
                    {tab.id === activeId ? "✓ " : ""}
                    {tab.name}
                    {tab.content === tab.savedContent ? "" : " •"}
                  </span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
        {hasDocument && dirty ? (
          <span aria-label="未保存" className="titlebar-dirty" title="未保存" />
        ) : null}
      </div>

      <div className="topbar-actions">
        {hasDocument ? (
          <fieldset className="view-switch">
            <legend className="sr-only">视图模式</legend>
            {modes.map(({ icon: Icon, label, value }) => (
              <button
                aria-pressed={mode === value}
                className="view-switch-button"
                key={value}
                onClick={() => {
                  onModeChange(value);
                }}
                title={label}
                type="button"
              >
                <Icon className="size-3.5" />
                <span className="hidden sm:inline">{label}</span>
                <span className="sr-only sm:hidden">{label}</span>
              </button>
            ))}
          </fieldset>
        ) : null}

        {isDesktop ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  aria-label="文件"
                  size="icon-sm"
                  title="文件"
                  variant="ghost"
                />
              }
            >
              <EllipsisIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuItem onClick={onNew}>
                <FilePlusIcon />
                新建
                <DropdownMenuShortcut>Ctrl+N</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuItem onClick={onQuickOpen}>
                <SearchIcon />
                快速打开…
                <DropdownMenuShortcut>Ctrl+P</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuItem onClick={onOpenFile}>
                <FolderOpenIcon />
                打开文件…
                <DropdownMenuShortcut>Ctrl+O</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuItem onClick={onOpenFolder}>
                <FolderPlusIcon />
                打开文件夹…
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem disabled={!hasDocument} onClick={onSave}>
                <SaveIcon />
                保存
                <DropdownMenuShortcut>Ctrl+S</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!hasDocument} onClick={onSaveAs}>
                <SaveAllIcon />
                另存为…
                <DropdownMenuShortcut>Ctrl+Shift+S</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                disabled={!hasDocument}
                onClick={() => {
                  onExport("html");
                }}
              >
                <FileCodeIcon />
                导出 HTML…
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <Button
            aria-label="新建文档"
            onClick={onNew}
            size="icon-sm"
            title="新建文档"
            variant="ghost"
          >
            <PlusIcon />
          </Button>
        )}
        <Button
          aria-label="命令面板"
          title="命令面板 (Ctrl+K)"
          variant="ghost"
          size="icon-sm"
          onClick={onCommands}
        >
          <SearchIcon />
        </Button>
        <Button
          aria-label={dark ? "切换到纯白" : "切换到墨夜"}
          onClick={() => {
            setTheme(dark ? "white" : "dark");
          }}
          size="icon-sm"
          variant="ghost"
        >
          {dark ? <SunIcon /> : <MoonIcon />}
        </Button>
        <SettingsDialog />
        <AboutDialog />
      </div>
      <WindowControls />
    </header>
  );
};
