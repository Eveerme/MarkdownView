import { Maximize2Icon, Minimize2Icon, MinusIcon, XIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { desktop } from "#src/lib/desktop.ts";

export const WindowControls = () => {
  const bridge = desktop();
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (bridge === null) {
      return () => {
        // The browser preview has no native window.
      };
    }

    let active = true;

    void (async () => {
      try {
        const value = await bridge.isWindowMaximized();

        if (active) {
          setMaximized(value);
        }
      } catch {
        // The browser preview has no native window.
      }
    })();

    return () => {
      active = false;
    };
  }, [bridge]);

  if (bridge === null) {
    return null;
  }

  return (
    <div className="window-controls">
      <button
        aria-label="最小化"
        onClick={() => {
          void bridge.minimizeWindow();
        }}
        type="button"
      >
        <MinusIcon />
      </button>
      <button
        aria-label={maximized ? "还原" : "最大化"}
        onClick={() => {
          void (async () => {
            setMaximized(await bridge.toggleMaximizeWindow());
          })();
        }}
        type="button"
      >
        {maximized ? <Minimize2Icon /> : <Maximize2Icon />}
      </button>
      <button
        aria-label="关闭"
        className="window-close"
        onClick={() => {
          void bridge.closeWindow();
        }}
        type="button"
      >
        <XIcon />
      </button>
    </div>
  );
};
