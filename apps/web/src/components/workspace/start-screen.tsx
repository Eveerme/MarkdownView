import {
  FileTextIcon,
  FolderOpenIcon,
  FolderPlusIcon,
  PlusIcon,
} from "lucide-react";
import { useEffect, useState } from "react";

import type { RecentFile } from "@markdownview/desktop-contract";
import { Button } from "@markdownview/ui/components/button";

import { formatRecentTime } from "#src/lib/recent-time.ts";

interface StartScreenProps {
  isDesktop: boolean;
  onNew: () => void;
  onOpenFile: () => void;
  onOpenFolder: () => void;
  onOpenRecent: (path: string) => void;
  recentFiles: RecentFile[];
  /** False when the sidebar already lists the same recent files. */
  showRecent: boolean;
}

const shortcut = (keys: string) => (
  <kbd className="start-screen-key">{keys}</kbd>
);

/** What the pane shows while the workspace holds no document. */
export const StartScreen = ({
  isDesktop,
  onNew,
  onOpenFile,
  onOpenFolder,
  onOpenRecent,
  recentFiles,
  showRecent,
}: StartScreenProps) => {
  const recents = showRecent ? recentFiles.slice(0, 3) : [];
  const hasRecents = recents.length > 0;
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 60_000);

    return () => {
      clearInterval(timer);
    };
  }, []);

  return (
    <section
      aria-label="开始"
      className={`start-screen ${hasRecents ? "" : "start-screen-solo"}`}
    >
      <div className="start-screen-grid">
        <div className="start-screen-actions">
          <span className="start-screen-kicker">开始</span>
          <h2 className="start-screen-title">没有打开的文档</h2>
          <p className="start-screen-copy">
            {isDesktop
              ? "新建一篇空白 Markdown，或者打开磁盘上的笔记，从这里继续。"
              : "新建一篇空白 Markdown，直接在浏览器里预览。"}
          </p>

          <div className="start-screen-buttons">
            <Button onClick={onNew}>
              <PlusIcon />
              新建文档
              {shortcut("Ctrl N")}
            </Button>

            {isDesktop ? (
              <>
                <Button
                  className="justify-start"
                  onClick={onOpenFile}
                  size="sm"
                  variant="ghost"
                >
                  <FolderOpenIcon />
                  打开文件…
                  {shortcut("Ctrl O")}
                </Button>
                <Button
                  className="justify-start"
                  onClick={onOpenFolder}
                  size="sm"
                  variant="ghost"
                >
                  <FolderPlusIcon />
                  打开文件夹…
                </Button>
              </>
            ) : null}
          </div>

          <p className="start-screen-hint">
            {isDesktop
              ? "双击 .md 文件也可以直接打开。"
              : "文件读写需在桌面版使用。"}
          </p>
        </div>

        {hasRecents ? (
          <div className="start-screen-recent">
            <div className="start-screen-recent-head">
              <span>最近</span>
              <span>{recents.length} 个文件</span>
            </div>
            <div className="start-screen-recent-list">
              {recents.map((file) => {
                const time = formatRecentTime(file.openedAt, now);

                return (
                  <button
                    aria-label={`${file.name}，${file.directory}`}
                    className="start-screen-recent-item"
                    key={file.path}
                    onClick={() => {
                      onOpenRecent(file.path);
                    }}
                    title={file.path}
                    type="button"
                  >
                    <FileTextIcon />
                    <span className="start-screen-recent-name">
                      {file.name}
                    </span>
                    {time === null ? null : (
                      <span className="start-screen-recent-time">{time}</span>
                    )}
                  </button>
                );
              })}
            </div>
            <p className="start-screen-note">
              已保存过的文件，停笔约 1 秒自动保存。
            </p>
          </div>
        ) : null}
      </div>
    </section>
  );
};
