import type { EditorView } from "@codemirror/view";
import {
  BoldIcon,
  ItalicIcon,
  CodeIcon,
  StrikethroughIcon,
  LinkIcon,
} from "lucide-react";
import type { CSSProperties } from "react";
import { useEffect, useState } from "react";

import { Button } from "@markdownview/ui/components/button";

const formats = [
  { label: "加粗", icon: BoldIcon, mark: "**" },
  { label: "斜体", icon: ItalicIcon, mark: "*" },
  { label: "删除线", icon: StrikethroughIcon, mark: "~~" },
  { label: "行内代码", icon: CodeIcon, mark: "`" },
  { label: "插入链接", icon: LinkIcon, mark: "[" },
];

export const FormatBar = ({ view }: { view: EditorView }) => {
  const [position, setPosition] = useState<{
    top: number;
    left: number;
  } | null>(null);

  useEffect(() => {
    const locate = () => {
      const selection = view.state.selection.main;

      const rect =
        view.hasFocus && !selection.empty
          ? view.coordsAtPos(selection.head)
          : null;

      const bounds = view.scrollDOM.getBoundingClientRect();

      if (!rect || rect.bottom < bounds.top || rect.top > bounds.bottom) {
        setPosition(null);

        return;
      }

      setPosition({
        top: rect.top < bounds.top + 48 ? rect.bottom + 6 : rect.top - 46,
        left: Math.max(
          bounds.left,
          Math.min(bounds.right - 174, rect.left - 87)
        ),
      });
    };

    document.addEventListener("selectionchange", locate);
    view.scrollDOM.addEventListener("scroll", locate);
    window.addEventListener("resize", locate);

    return () => {
      document.removeEventListener("selectionchange", locate);
      view.scrollDOM.removeEventListener("scroll", locate);
      window.removeEventListener("resize", locate);
    };
  }, [view]);

  if (!position) {
    return null;
  }

  const apply = (mark: string) => {
    const { from, to } = view.state.selection.main;

    if (from === to) {
      return;
    }

    const link = mark === "[";

    const insert =
      mark + view.state.sliceDoc(from, to) + (link ? "](https://)" : mark);

    const anchor = link ? to + 3 : to + 2 * mark.length;
    view.dispatch({
      changes: { from, to, insert },
      selection: { anchor, head: link ? anchor + 8 : anchor },
    });
    view.focus();
    setPosition(null);
  };

  const style: CSSProperties & Record<`--${string}`, string> = {
    "--format-top": `${position.top}px`,
    "--format-left": `${position.left}px`,
  };

  return (
    <div
      className="bg-popover fixed top-(--format-top) left-(--format-left) z-20 flex rounded-lg border p-1 shadow-md"
      style={style}
    >
      {formats.map(({ label, icon: Icon, mark }) => (
        <Button
          key={label}
          aria-label={label}
          title={label}
          variant="ghost"
          size="icon-sm"
          onMouseDown={(event) => {
            event.preventDefault();
          }}
          onClick={() => {
            apply(mark);
          }}
        >
          <Icon />
        </Button>
      ))}
    </div>
  );
};
