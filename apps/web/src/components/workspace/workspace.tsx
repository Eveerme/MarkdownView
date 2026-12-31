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
import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";

import { ConfirmDialog } from "#src/components/workspace/confirm-dialog.tsx";
import { FileSidebar } from "#src/components/workspace/file-sidebar.tsx";
import { QuickOpen } from "#src/components/workspace/quick-open.tsx";
import { SearchPanel } from "#src/components/workspace/search-panel.tsx";
import { StartScreen } from "#src/components/workspace/start-screen.tsx";
import { StatusBar } from "#src/components/workspace/status-bar.tsx";
import { TabBar } from "#src/components/workspace/tab-bar.tsx";
import { Titlebar } from "#src/components/workspace/titlebar.tsx";
import { Topbar } from "#src/components/workspace/topbar.tsx";
import type { SearchSnapshot } from "#src/lib/document-search.ts";
import { readingLineOf } from "#src/lib/reading-line.ts";
import { useScrollSync } from "#src/lib/use-scroll-sync.ts";
import { useSettings } from "#src/lib/use-settings.tsx";
import { useWorkspace } from "#src/lib/use-workspace.ts";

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

export const Workspace = () => {
  const workspace = useWorkspace();
  const { settings, update } = useSettings();
  const [ratio, setRatio] = useState(settings.splitRatio);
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

  const focusLine = useCallback((line: number) => {
    actions.current.focusLine(line);
  }, []);

  const split = workspace.mode === "split";
  const hasDocument = workspace.tabs.length > 0;
  const showSidebar = workspace.isDesktop && workspace.sidebarOpen;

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
    const startWidth = sidebarWidthRef.current;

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

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) {
        return;
      }

      const modifier = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();

      if (modifier && !event.altKey && key === "f") {
        event.preventDefault();
        openSearch(false);

        return;
      }

      if (modifier && !event.altKey && key === "h") {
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
  }, [closeSearch, openSearch, searchOpen]);

  return (
    <div className="workspace-shell" style={stageStyle}>
      <Titlebar dirty={workspace.dirty} fileName={workspace.fileName} />

      <Topbar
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
          workspace.setQuickOpen(true);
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
        saving={workspace.saving}
        sidebarOpen={workspace.sidebarOpen}
      />

      <div
        className={`workspace-body ${showSidebar ? "" : "workspace-body--wide"}`}
        ref={workspaceBody}
        style={bodyStyle}
      >
        {showSidebar ? (
          <FileSidebar
            activePath={workspace.filePath}
            expanded={workspace.expandedFolders}
            folders={workspace.folders}
            onClearRecent={() => {
              void workspace.actions.clearRecentFiles();
            }}
            onNew={() => {
              workspace.actions.newDocument();
            }}
            onOpen={(path) => {
              workspace.actions.openPath(path);
            }}
            onOpenFile={() => {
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
            outline={
              <Suspense fallback={null}>
                <OutlineList
                  content={workspace.content}
                  documentId={workspace.activeId}
                  editorView={editorView}
                  onReveal={(item) => {
                    workspace.actions.revealOutline(item);
                  }}
                  preview={previewElement}
                />
              </Suspense>
            }
            recentFiles={workspace.recentFiles}
            view={workspace.sidebarView}
          />
        ) : null}

        {showSidebar ? (
          <button
            aria-label="调整侧边栏宽度"
            className="sidebar-resizer"
            onPointerDown={startSidebarResize}
            title="拖动调整侧栏宽度"
            type="button"
          >
            <span aria-hidden="true" className="sidebar-resizer-grip" />
          </button>
        ) : null}

        <div className="workspace-main">
          {hasDocument ? (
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

      <QuickOpen
        folders={workspace.folders}
        onClose={() => {
          workspace.setQuickOpen(false);
        }}
        onOpen={(path) => {
          workspace.actions.openPath(path);
        }}
        onSwitch={(id) => {
          workspace.actions.switchTab(id);
        }}
        open={workspace.quickOpen}
        recent={workspace.recentFilesForSearch}
        tabs={workspace.tabs}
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
