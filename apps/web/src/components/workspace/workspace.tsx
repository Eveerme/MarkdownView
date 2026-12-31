import type { EditorView } from "@codemirror/view";
import {
  lazy,
  Suspense,
  useCallback,
  useDeferredValue,
  useEffect,
  useRef,
  useState,
} from "react";
import type {
  ReactNode,
  CSSProperties,
  PointerEvent as ReactPointerEvent,
} from "react";

import { ConfirmDialog } from "#src/components/workspace/confirm-dialog.tsx";
import { FileSidebar } from "#src/components/workspace/file-sidebar.tsx";
import { QuickOpen } from "#src/components/workspace/quick-open.tsx";
import { SearchPanel } from "#src/components/workspace/search-panel.tsx";
import { StartScreen } from "#src/components/workspace/start-screen.tsx";
import { StatusBar } from "#src/components/workspace/status-bar.tsx";
import { TabBar } from "#src/components/workspace/tab-bar.tsx";
import { Topbar } from "#src/components/workspace/topbar.tsx";
import type { SearchSnapshot } from "#src/lib/document-search.ts";
import { readingLineOf } from "#src/lib/reading-line.ts";
import { useScrollSync } from "#src/lib/use-scroll-sync.ts";
import { useSettings } from "#src/lib/use-settings.tsx";
import { useWorkspace } from "#src/lib/use-workspace.ts";

import { FormatBar } from "./format-bar.tsx";

const EditorPane = lazy(async () => {
  const { EditorPane: Editor } =
    await import("#src/components/workspace/editor-pane.tsx");

  return { default: Editor };
});

const PreviewPane = lazy(async () => {
  const { PreviewPane: Preview } =
    await import("#src/components/workspace/preview-pane.tsx");

  return { default: Preview };
});

const OutlineList = lazy(async () => {
  const { OutlineList: Outline } =
    await import("#src/components/workspace/outline-list.tsx");

  return { default: Outline };
});

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

/** The split minimums are px lengths in CSS, which Number() would read as NaN. */
const pixels = (styles: CSSStyleDeclaration, property: string) =>
  // oxlint-disable-next-line unicorn/prefer-number-coercion
  Number.parseFloat(styles.getPropertyValue(property)) || 0;

const defaultSidebarWidth = 248;

/** The width the reader last dragged the sidebar to, remembered across sessions. */
const storedSidebarWidth = () => {
  const raw = localStorage.getItem("markdownview:sidebar-width");
  const stored = raw === null || raw.trim() === "" ? Number.NaN : Number(raw);

  return clamp(
    Number.isFinite(stored) ? stored : defaultSidebarWidth,
    176,
    360
  );
};

type CustomProperties = CSSProperties & Record<`--${string}`, string>;

type WorkspaceState = ReturnType<typeof useWorkspace>;

const DocumentPanel = ({
  workspace,
  pinned,
  onPin,
  onResize,
  outline,
}: {
  workspace: WorkspaceState;
  pinned: boolean;
  onPin: () => void;
  onResize: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  outline: ReactNode;
}) => {
  const dismissPanel = () => {
    if (!pinned) {
      workspace.setSidebarOpen(false);
    }
  };

  return (
    <>
      <FileSidebar
        pinned={pinned}
        onPin={onPin}
        onSearch={() => {
          dismissPanel();
          workspace.setPalette("files");
        }}
        activePath={workspace.filePath}
        expanded={workspace.expandedFolders}
        folders={workspace.folders}
        onClearRecent={() => {
          void workspace.actions.clearRecentFiles();
        }}
        onNew={() => {
          dismissPanel();
          workspace.actions.newDocument();
        }}
        onOpen={(path) => {
          dismissPanel();
          workspace.actions.openPath(path);
        }}
        onOpenFile={() => {
          dismissPanel();
          workspace.actions.openFile();
        }}
        onOpenFolder={() => {
          workspace.actions.openFolder();
        }}
        onRefresh={(folderPath) => {
          workspace.actions.refreshFolder(folderPath);
        }}
        onRemove={(folderPath) => {
          void workspace.actions.removeFolder(folderPath);
        }}
        onRevealFile={(path) => {
          void workspace.actions.revealFile(path);
        }}
        onRevealFolder={(path) => {
          void workspace.actions.revealFolder(path);
        }}
        onToggleFolder={(key) => {
          workspace.actions.toggleFolder(key);
        }}
        onViewChange={(view) => {
          workspace.setSidebarView(view);
        }}
        outline={outline}
        recentFiles={workspace.recentFiles}
        view={workspace.sidebarView}
      />
      {pinned ? null : (
        <button
          type="button"
          className="panel-backdrop"
          aria-label="关闭文档面板"
          onClick={dismissPanel}
        />
      )}
      {pinned ? (
        <button
          aria-label="调整侧边栏宽度"
          className="sidebar-resizer"
          onPointerDown={onResize}
          title="拖动调整侧栏宽度"
          type="button"
        >
          <span aria-hidden="true" className="sidebar-resizer-grip" />
        </button>
      ) : null}
    </>
  );
};

const WorkspacePalette = ({
  workspace,
  showTabs,
  onToggleTabs,
  onSearch,
}: {
  workspace: WorkspaceState;
  showTabs: boolean;
  onToggleTabs: () => void;
  onSearch: (replace: boolean) => void;
}) => {
  const { settings, update } = useSettings();

  if (!workspace.palette) {
    return null;
  }

  const hasDocument = workspace.tabs.length > 0;

  return (
    <QuickOpen
      folders={workspace.folders}
      onClose={() => {
        workspace.setPalette(null);
      }}
      onOpen={(path) => {
        workspace.actions.openPath(path);
      }}
      onSwitch={(id) => {
        workspace.actions.switchTab(id);
      }}
      palette={workspace.palette}
      commands={[
        {
          name: "新建文档",
          location: "Ctrl+N",
          run: workspace.actions.newDocument,
        },
        ...(workspace.isDesktop
          ? [
              {
                name: "打开文件",
                location: "Ctrl+O",
                run: workspace.actions.openFile,
              },
              {
                name: "打开文件夹",
                location: "",
                run: workspace.actions.openFolder,
              },
            ]
          : []),
        ...(hasDocument
          ? [
              {
                name: "切换到阅读",
                location: "",
                run: () => {
                  workspace.setMode("preview");
                },
              },
              {
                name: "切换到写作",
                location: "",
                run: () => {
                  workspace.setMode("edit");
                },
              },
              {
                name: "切换到分屏",
                location: "",
                run: () => {
                  workspace.setMode("split");
                },
              },
              {
                name: showTabs ? "隐藏标签栏" : "显示标签栏",
                location: "",
                run: onToggleTabs,
              },
              {
                name: settings.focusMode ? "退出专注模式" : "开启专注模式",
                location: "",
                run: () => {
                  update({ focusMode: !settings.focusMode });
                },
              },
              {
                name: "查找与替换",
                location: "Ctrl+H",
                run: () => {
                  onSearch(true);
                },
              },
            ]
          : []),
        ...(hasDocument && workspace.isDesktop
          ? [
              {
                name: "另存为",
                location: "Ctrl+Shift+S",
                run: () => {
                  void workspace.actions.saveAs();
                },
              },
              {
                name: "保存",
                location: "Ctrl+S",
                run: () => {
                  void workspace.actions.save();
                },
              },
              {
                name: "导出 HTML",
                location: "",
                run: () => {
                  void workspace.actions.exportDocument("html");
                },
              },
            ]
          : []),
      ]}
      recent={workspace.recentFilesForSearch}
      tabs={workspace.tabs}
    />
  );
};

const PaneTools = ({
  mode,
  showSidebar,
  outline,
  editorView,
}: {
  mode: WorkspaceState["mode"];
  showSidebar: boolean;
  outline: ReactNode;
  editorView: EditorView | null;
}) => (
  <>
    {" "}
    {mode === "preview" && !showSidebar ? (
      <div className="margin-outline">
        <span>篇内目录</span>
        {outline}
      </div>
    ) : null}
    {mode !== "preview" && editorView ? <FormatBar view={editorView} /> : null}
  </>
);

export const Workspace = () => {
  const workspace = useWorkspace();
  const { settings, update } = useSettings();
  const [ratio, setRatio] = useState(settings.splitRatio);

  const [showTabs, setShowTabs] = useState(
    () => localStorage.getItem("markdownview:tabs") === "true"
  );

  const [pinned, setPinned] = useState(false);
  const [sidebarWidth, setSidebarWidth] = useState(storedSidebarWidth);

  const [editorView, setEditorView] = useState<EditorView | null>(null);

  const [previewElement, setPreviewElement] = useState<HTMLDivElement | null>(
    null
  );

  const [searchOpen, setSearchOpen] = useState(false);
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [searchSignal, setSearchSignal] = useState(0);

  const [searchSnapshot, setSearchSnapshot] = useState<SearchSnapshot | null>(
    null
  );

  const panes = useRef<HTMLDivElement>(null);
  const workspaceBody = useRef<HTMLDivElement>(null);
  const ratioRef = useRef(settings.splitRatio);
  const sidebarWidthRef = useRef(sidebarWidth);

  // Typing must not wait for the preview to re-parse the whole document.
  const previewContent = useDeferredValue(workspace.content);

  const actions = useRef(workspace.actions);

  useEffect(() => {
    actions.current = workspace.actions;
  });

  // A switch measures the panes as they stand before the other one unmounts, so
  // the line it carries over is the one the reader is looking at. The preview
  // answers whenever it is open: it is the reading surface of a split.
  const { mode, registerReader } = workspace;

  useEffect(() => {
    registerReader(() =>
      readingLineOf(
        mode === "preview" ? null : editorView,
        mode === "edit" ? null : previewElement
      )
    );
  }, [editorView, mode, previewElement, registerReader]);

  // The preview is memoized, so its handlers keep one identity for its lifetime.
  const openLink = useCallback((href: string) => {
    void actions.current.openLink(href);
  }, []);

  const clearPreviewTarget = useCallback(() => {
    actions.current.clearPreviewTarget();
  }, []);

  const focusLine = useCallback((line: number, edit = false) => {
    actions.current.focusLine(line, edit);
  }, []);

  const split = workspace.mode === "split";
  const hasDocument = workspace.tabs.length > 0;
  const showSidebar = workspace.isDesktop && workspace.sidebarOpen;

  const outline = (
    <Suspense fallback={null}>
      <OutlineList
        content={workspace.content}
        documentId={workspace.activeId}
        editorView={editorView}
        onReveal={(item) => {
          if (!pinned) {
            workspace.setSidebarOpen(false);
          }

          workspace.actions.revealOutline(item);
        }}
        preview={previewElement}
      />
    </Suspense>
  );

  const toggleTabs = () => {
    localStorage.setItem("markdownview:tabs", String(!showTabs));
    setShowTabs(!showTabs);
  };

  // The sidebar's recent view already lists these files; the start screen only
  // carries them when the sidebar cannot.
  const showStartRecent = !(showSidebar && workspace.sidebarView === "recent");

  const editorClassName = split
    ? "split-editor min-h-0 min-w-0"
    : "min-h-0 min-w-0 flex-1";

  useScrollSync({
    content: previewContent,
    editorView,
    enabled: split && settings.syncScroll,
    preview: previewElement,
  });

  useEffect(() => {
    panes.current?.style.setProperty(
      "--split-ratio",
      `${Math.round(ratio * 1000) / 10}%`
    );
  }, [ratio]);

  const stageStyle: CustomProperties = {
    "--editor-font-size": `${settings.editorFontSize}px`,
    "--preview-font-size": `${settings.previewFontSize}px`,
    "--reading-measure": `${settings.readingWidth}ch`,
  };

  const bodyStyle: CustomProperties = {
    "--sidebar-width": `${sidebarWidth}px`,
  };

  const applyRatio = (next: number) => {
    const rounded = Math.round(clamp(next, 0.28, 0.72) * 1000) / 1000;

    ratioRef.current = rounded;
    setRatio(rounded);
  };

  const startResize = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const container = panes.current;

    if (container === null) {
      return;
    }

    event.preventDefault();

    const bounds = container.getBoundingClientRect();
    const styles = getComputedStyle(container);
    const editorMin = pixels(styles, "--split-editor-min");
    const previewMin = pixels(styles, "--split-preview-min");
    const dividerWidth = event.currentTarget.getBoundingClientRect().width;
    // Dragging stops where the CSS floor stops, so the handle stays under the pointer.
    const lowest = Math.max(0.28, editorMin / bounds.width);

    const highest = Math.min(
      0.72,
      (bounds.width - dividerWidth - previewMin) / bounds.width
    );

    const move = (moveEvent: PointerEvent) => {
      const next = (moveEvent.clientX - bounds.left) / bounds.width;

      applyRatio(Math.min(Math.max(next, lowest), Math.max(lowest, highest)));
    };

    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      document.body.classList.remove("cursor-col-resize", "select-none");
      update({ splitRatio: ratioRef.current });
    };

    document.body.classList.add("cursor-col-resize", "select-none");
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
  };

  const startSidebarResize = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const container = workspaceBody.current;

    if (container === null) {
      return;
    }

    event.preventDefault();

    const bounds = container.getBoundingClientRect();
    const startX = event.clientX;
    const startWidth = event.currentTarget.offsetLeft;

    const move = (moveEvent: PointerEvent) => {
      const highest = Math.min(360, bounds.width - 320);

      const next = clamp(
        startWidth + moveEvent.clientX - startX,
        176,
        Math.max(176, highest)
      );

      sidebarWidthRef.current = next;
      setSidebarWidth(next);
    };

    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      document.body.classList.remove("cursor-col-resize", "select-none");
      localStorage.setItem(
        "markdownview:sidebar-width",
        String(sidebarWidthRef.current)
      );
    };

    document.body.classList.add("cursor-col-resize", "select-none");
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
  };

  const handleImagePaste = async (file: File) => {
    const snippet = await workspace.actions.saveImage(file);

    return snippet;
  };

  const openSearch = useCallback((withReplace: boolean) => {
    setReplaceOpen(withReplace);
    setSearchOpen(true);
    setSearchSignal((current) => current + 1);
  }, []);

  const closeSearch = useCallback(() => {
    setSearchOpen(false);
    setReplaceOpen(false);
  }, []);

  const { setPalette, setSidebarOpen } = workspace;
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) {
        return;
      }

      const modifier = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();

      if (modifier && !event.altKey && key === "k") {
        event.preventDefault();
        setPalette("commands");

        return;
      }

      if (event.key === "Escape" && showSidebar && !pinned && !searchOpen) {
        setSidebarOpen(false);

        return;
      }

      if (hasDocument && modifier && !event.altKey && key === "f") {
        event.preventDefault();
        openSearch(false);

        return;
      }

      if (hasDocument && modifier && !event.altKey && key === "h") {
        event.preventDefault();
        openSearch(true);

        return;
      }

      if (event.key === "Escape" && searchOpen) {
        event.preventDefault();
        closeSearch();
      }
    };

    window.addEventListener("keydown", handleKeyDown);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [
    closeSearch,
    openSearch,
    searchOpen,
    showSidebar,
    pinned,
    setSidebarOpen,
    setPalette,
    hasDocument,
  ]);

  return (
    <div className="workspace-shell" style={stageStyle}>
      <Topbar
        activeId={workspace.activeId}
        tabs={workspace.tabs}
        onClose={(id) => {
          workspace.actions.closeTab(id);
        }}
        onSwitch={(id) => {
          workspace.actions.switchTab(id);
        }}
        showTabs={showTabs}
        onToggleTabs={toggleTabs}
        onCommands={() => {
          setPalette("commands");
        }}
        dirty={workspace.dirty}
        fileName={workspace.fileName}
        isDesktop={workspace.isDesktop}
        mode={workspace.mode}
        onExport={(format) => {
          void workspace.actions.exportDocument(format);
        }}
        onModeChange={(next) => {
          workspace.setMode(next);
        }}
        onNew={() => {
          workspace.actions.newDocument();
        }}
        onOpenFile={() => {
          workspace.actions.openFile();
        }}
        onOpenFolder={() => {
          workspace.actions.openFolder();
        }}
        onQuickOpen={() => {
          setPalette("files");
        }}
        onSave={() => {
          void workspace.actions.save();
        }}
        onSaveAs={() => {
          void workspace.actions.saveAs();
        }}
        onToggleSidebar={() => {
          workspace.setSidebarOpen(!workspace.sidebarOpen);
        }}
        sidebarOpen={workspace.sidebarOpen}
      />

      <div
        className={`workspace-body ${showSidebar && pinned ? "" : "workspace-body--wide"}`}
        ref={workspaceBody}
        style={bodyStyle}
      >
        {showSidebar ? (
          <DocumentPanel
            workspace={workspace}
            pinned={pinned}
            onPin={() => {
              setPinned(!pinned);
            }}
            onResize={startSidebarResize}
            outline={outline}
          />
        ) : null}
        <div className="workspace-main">
          {hasDocument && showTabs ? (
            <TabBar
              activeId={workspace.activeId}
              onClose={(id) => {
                workspace.actions.closeTab(id);
              }}
              onNew={() => {
                workspace.actions.newDocument();
              }}
              onSelect={(id) => {
                workspace.actions.switchTab(id);
              }}
              tabs={workspace.tabs}
            />
          ) : null}

          <div
            className={`workspace-content workspace-panes ${
              split ? "split-panes" : ""
            }`}
            ref={panes}
          >
            {hasDocument ? (
              <>
                <PaneTools
                  mode={mode}
                  showSidebar={showSidebar}
                  outline={outline}
                  editorView={editorView}
                />
                {workspace.mode !== "preview" || searchOpen ? (
                  <div
                    className={
                      workspace.mode === "preview" ? "hidden" : editorClassName
                    }
                  >
                    <Suspense fallback={null}>
                      <EditorPane
                        focusMode={settings.focusMode}
                        lineNumbers={settings.lineNumbers}
                        onChange={workspace.handleContentChange}
                        onImagePaste={handleImagePaste}
                        onViewChange={setEditorView}
                        reveal={workspace.editorReveal}
                        typewriterMode={settings.typewriterMode}
                        value={workspace.content}
                        wordWrap={settings.wordWrap}
                      />
                    </Suspense>
                  </div>
                ) : null}

                {split ? (
                  <button
                    aria-label="调整分栏宽度"
                    className="workspace-divider group"
                    onDoubleClick={() => {
                      applyRatio(0.5);
                      update({ splitRatio: ratioRef.current });
                    }}
                    onPointerDown={startResize}
                    title="拖动调整宽度，双击恢复 50%"
                    type="button"
                  >
                    <span
                      aria-hidden="true"
                      className="workspace-divider-track"
                    />
                    <span
                      aria-hidden="true"
                      className="workspace-divider-grip"
                    />
                  </button>
                ) : null}

                {workspace.mode === "edit" ? null : (
                  <div
                    className={
                      split
                        ? "split-preview min-h-0 min-w-0"
                        : "min-h-0 min-w-0 flex-1"
                    }
                  >
                    <Suspense fallback={null}>
                      <PreviewPane
                        content={previewContent}
                        documentId={workspace.activeId}
                        filePath={workspace.filePath}
                        key={workspace.filePath ?? "scratch"}
                        onOpenLink={openLink}
                        onScrollContainerChange={setPreviewElement}
                        onScrollHandled={clearPreviewTarget}
                        onSelectLine={focusLine}
                        scrollTarget={workspace.previewTarget}
                        search={searchSnapshot}
                        searchSource={workspace.content}
                        showFrontMatter={settings.showFrontMatter}
                      />
                    </Suspense>
                  </div>
                )}
              </>
            ) : (
              <StartScreen
                isDesktop={workspace.isDesktop}
                onNew={() => {
                  workspace.actions.newDocument();
                }}
                onOpenFile={() => {
                  workspace.actions.openFile();
                }}
                onOpenFolder={() => {
                  workspace.actions.openFolder();
                }}
                onOpenRecent={(path) => {
                  workspace.actions.openPath(path);
                }}
                recentFiles={workspace.recentFiles}
                showRecent={showStartRecent}
              />
            )}

            <SearchPanel
              content={workspace.content}
              documentId={workspace.activeId}
              focusSignal={searchSignal}
              onClose={closeSearch}
              onSearchChange={setSearchSnapshot}
              open={searchOpen}
              previewMode={workspace.mode === "preview"}
              replaceOpen={replaceOpen}
              view={editorView}
            />
          </div>

          <StatusBar
            mode={mode}
            preview={previewElement}
            focus={settings.focusMode}
            sync={settings.syncScroll}
            content={workspace.content}
            dirty={workspace.dirty}
            fileName={workspace.fileName}
            filePath={workspace.filePath}
            isDesktop={workspace.isDesktop}
            savedAt={workspace.savedAt}
            saving={workspace.saving}
          />
        </div>
      </div>

      <WorkspacePalette
        workspace={workspace}
        showTabs={showTabs}
        onToggleTabs={toggleTabs}
        onSearch={openSearch}
      />
      <ConfirmDialog
        message={workspace.confirmation.message}
        onCancel={() => {
          workspace.confirmation.settle(false);
        }}
        onConfirm={() => {
          workspace.confirmation.settle(true);
        }}
        open={workspace.confirmation.open}
      />
    </div>
  );
};
