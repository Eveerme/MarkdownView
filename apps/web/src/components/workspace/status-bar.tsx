import { useDeferredValue, useMemo, useState, useEffect } from "react";

import { useEditorCursor } from "#src/lib/editor-cursor.ts";
import {
  countCharacters,
  countLines,
  countWords,
} from "#src/lib/markdown-stats.ts";
import { useSelectionCount } from "#src/lib/use-selection-count.ts";
import type { ViewMode } from "#src/lib/use-workspace.ts";

const timeFormat = new Intl.DateTimeFormat("zh-CN", {
  hour: "2-digit",
  minute: "2-digit",
});

interface StatusBarProps {
  mode: ViewMode;
  preview: HTMLDivElement | null;
  focus: boolean;
  sync: boolean;
  content: string;
  dirty: boolean;
  fileName: string | null;
  filePath: string | null;
  isDesktop: boolean;
  savedAt: number | null;
  saving: boolean;
}

const saveState = ({
  dirty,
  filePath,
  isDesktop,
  savedAt,
  saving,
}: Pick<
  StatusBarProps,
  "dirty" | "filePath" | "isDesktop" | "savedAt" | "saving"
>) => {
  if (saving) {
    return "保存中…";
  }

  if (dirty) {
    return "未保存";
  }

  if (savedAt !== null) {
    return `已保存 ${timeFormat.format(savedAt)}`;
  }

  if (!isDesktop) {
    return "浏览器预览";
  }

  return filePath === null ? "未保存到磁盘" : "已保存";
};

const ReadingProgress = ({ preview }: { preview: HTMLDivElement }) => {
  const [percent, setPercent] = useState(0);
  useEffect(() => {
    const measure = () => {
      const range = preview.scrollHeight - preview.clientHeight;
      setPercent(
        range > 0 ? Math.round((preview.scrollTop * 100) / range) : 100
      );
    };

    const observer = new ResizeObserver(measure);
    observer.observe(preview);
    const page = preview.querySelector(".markdown-page");

    if (page) {
      observer.observe(page);
    }

    preview.addEventListener("scroll", measure);

    return () => {
      observer.disconnect();
      preview.removeEventListener("scroll", measure);
    };
  }, [preview]);

  return (
    <span>
      <span className="inline-block w-[5ch] text-right">{percent}%</span>
    </span>
  );
};

export const StatusBar = ({
  mode,
  preview,
  focus,
  sync,
  content,
  dirty,
  fileName,
  filePath,
  isDesktop,
  savedAt,
  saving,
}: StatusBarProps) => {
  const cursor = useEditorCursor();
  const selected = useSelectionCount();
  // The counts trail the text: a keystroke must not wait for a scan of the
  // whole document.
  const counted = useDeferredValue(content);
  const words = useMemo(() => countWords(counted), [counted]);
  const characters = countCharacters(counted);
  const lines = useMemo(() => countLines(counted), [counted]);

  if (fileName === null || (mode === "edit" && focus && selected === 0)) {
    return null;
  }

  return (
    <footer
      className="workspace-status"
      data-mode={mode}
      title={filePath ?? fileName}
    >
      {mode === "split" ? (
        <span title="光标位置">
          {cursor.line}:{cursor.column}
        </span>
      ) : null}
      {selected > 0 ? <span>选中 {selected} 字符</span> : null}
      <span title={`${characters} 字符 · ${lines} 行`}>{words} 字</span>
      {mode === "preview" ? (
        <>
          <span>约 {Math.max(1, Math.ceil(words / 400))} 分钟</span>
          {preview ? <ReadingProgress preview={preview} /> : null}
        </>
      ) : null}
      {mode === "split" ? <span>{sync ? "同步滚动" : "独立滚动"}</span> : null}
      {mode !== "preview" || dirty || saving ? (
        <span>
          {saveState({ dirty, filePath, isDesktop, savedAt, saving })}
        </span>
      ) : null}
    </footer>
  );
};
