import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export interface MenuItemDef {
  label: string;
  shortcut?: string;
  /** Step the item arrives in; shown in the "Coming soon" tooltip. */
  step?: number;
  /** Enabled items run this action. Disabled items are "Coming soon". */
  action?: () => void;
  /** Audit fix: when an item is disabled for a reason other than
   * "not built yet" (e.g. it needs a selection), show this instead
   * of the "Coming soon" tooltip. */
  disabledReason?: string;
}

export interface MenuDef {
  label: string;
  items: MenuItemDef[];
}

interface MenuBarProps {
  menus: MenuDef[];
}

/**
 * Top menu bar (spec §3). Menus open a simple dropdown; items for later
 * steps are disabled with a "Coming soon — Step N" tooltip (spec rule 6:
 * no fake features).
 *
 * Keyboard (Step 12 a11y audit): the bar is a real menubar — Left/Right
 * move between menus (and switch the open menu), Down opens a menu and
 * focuses its first enabled item, Up/Down move inside an open menu,
 * Enter runs the focused item, Escape closes and returns focus to the
 * menu button. Tab still moves through the bar like any other control.
 *
 * Fix round 8: the bar stays on ONE line on mobile — a single-line
 * horizontal scroller (overflow-x-auto, scrollbar hidden by the
 * app-wide rule in index.css), no wrapping. Menu buttons are 44px
 * tall on phone widths. The open menu's dropdown is portaled to
 * document.body and fixed-positioned under its button, because a
 * dropdown rendered inside an overflow-x-auto container would be
 * clipped by the scroll container.
 */
export default function MenuBar({ menus }: MenuBarProps) {
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  // Fixed position of the open menu's dropdown (viewport coords).
  const [menuAnchor, setMenuAnchor] = useState<{
    left: number;
    top: number;
  } | null>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const portalRef = useRef<HTMLDivElement | null>(null);
  const menuButtonRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const menuItemRefs = useRef<(HTMLButtonElement | null)[]>([]);

  useEffect(() => {
    if (openMenu === null) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        barRef.current !== null &&
        !barRef.current.contains(target) &&
        !(portalRef.current !== null && portalRef.current.contains(target))
      ) {
        setOpenMenu(null);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenMenu(null);
    };
    // A scroll or resize moves the anchor out from under the
    // dropdown, so the menu just closes instead of floating.
    const onScrollOrResize = () => setOpenMenu(null);
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", onScrollOrResize, true);
    window.addEventListener("resize", onScrollOrResize);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", onScrollOrResize, true);
      window.removeEventListener("resize", onScrollOrResize);
    };
  }, [openMenu]);

  const focusMenuButton = (index: number) => {
    const count = menus.length;
    const next = ((index % count) + count) % count;
    menuButtonRefs.current[next]?.focus();
  };

  const focusFirstMenuItem = (menuLabel: string) => {
    // The menu renders after setOpenMenu; focus on the next frame.
    requestAnimationFrame(() => {
      const menu = menus.find((m) => m.label === menuLabel);
      if (menu === undefined) return;
      const firstEnabled = menu.items.findIndex(
        (item) => item.action !== undefined,
      );
      if (firstEnabled === -1) return;
      menuItemRefs.current[firstEnabled]?.focus();
    });
  };

  /** Fixed position for a dropdown under its button, clamped on-screen. */
  const anchorFor = (button: HTMLButtonElement) => {
    const rect = button.getBoundingClientRect();
    const width = 224; // min-w-56
    const left = Math.min(
      Math.max(8, rect.left),
      Math.max(8, window.innerWidth - width - 8),
    );
    return { left, top: rect.bottom + 4 };
  };

  const openMenuFor = (menuLabel: string, button: HTMLButtonElement) => {
    setMenuAnchor(anchorFor(button));
    setOpenMenu(menuLabel);
    focusFirstMenuItem(menuLabel);
  };

  const toggleMenu = (menu: MenuDef, button: HTMLButtonElement) => {
    if (openMenu === menu.label) {
      setOpenMenu(null);
    } else {
      openMenuFor(menu.label, button);
    }
  };

  const onMenuButtonKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    index: number,
    menu: MenuDef,
  ) => {
    if (event.key === "ArrowRight") {
      event.preventDefault();
      const next = (index + 1) % menus.length;
      const nextButton = menuButtonRefs.current[next];
      focusMenuButton(next);
      if (openMenu !== null) {
        const nextLabel = menus[next]?.label ?? null;
        if (nextLabel !== null && nextButton !== null) {
          setMenuAnchor(anchorFor(nextButton));
          setOpenMenu(nextLabel);
          focusFirstMenuItem(nextLabel);
        } else {
          setOpenMenu(null);
        }
      }
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      const prev = (index - 1 + menus.length) % menus.length;
      const prevButton = menuButtonRefs.current[prev];
      focusMenuButton(prev);
      if (openMenu !== null) {
        const prevLabel = menus[prev]?.label ?? null;
        if (prevLabel !== null && prevButton !== null) {
          setMenuAnchor(anchorFor(prevButton));
          setOpenMenu(prevLabel);
          focusFirstMenuItem(prevLabel);
        } else {
          setOpenMenu(null);
        }
      }
    } else if (
      event.key === "ArrowDown" ||
      event.key === "Enter" ||
      event.key === " "
    ) {
      event.preventDefault();
      openMenuFor(menu.label, event.currentTarget);
    }
  };

  const onMenuItemKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    menuIndex: number,
    itemIndex: number,
    menu: MenuDef,
  ) => {
    const enabledIndexes = menu.items
      .map((item, i) => (item.action !== undefined ? i : -1))
      .filter((i) => i !== -1);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const position = enabledIndexes.indexOf(itemIndex);
      const nextPosition =
        event.key === "ArrowDown"
          ? (position + 1) % enabledIndexes.length
          : (position - 1 + enabledIndexes.length) % enabledIndexes.length;
      const nextIndex = enabledIndexes[nextPosition];
      if (nextIndex !== undefined) menuItemRefs.current[nextIndex]?.focus();
    } else if (event.key === "Escape") {
      event.preventDefault();
      setOpenMenu(null);
      menuButtonRefs.current[menuIndex]?.focus();
    } else if (event.key === "Tab") {
      setOpenMenu(null);
    }
  };

  const openMenuDef =
    openMenu !== null ? menus.find((m) => m.label === openMenu) : undefined;

  return (
    <>
      <div
        ref={barRef}
        // Fix round 8: single line on mobile — horizontal scroll
        // with no visible scrollbar (index.css hides it app-wide),
        // 44px-tall menu buttons below sm. Desktop unchanged.
        className="flex h-8 shrink-0 items-center gap-0.5 overflow-x-auto border-b border-hairline bg-panel px-2 max-sm:h-11"
        role="menubar"
        aria-label="Application menu"
      >
        {menus.map((menu, menuIndex) => {
          const isOpen = openMenu === menu.label;
          return (
            <div key={menu.label} className="relative shrink-0">
              <button
                type="button"
                ref={(el) => {
                  menuButtonRefs.current[menuIndex] = el;
                }}
                role="menuitem"
                aria-haspopup="true"
                aria-expanded={isOpen}
                onClick={(event) => toggleMenu(menu, event.currentTarget)}
                onKeyDown={(event) =>
                  onMenuButtonKeyDown(event, menuIndex, menu)
                }
                className={`whitespace-nowrap rounded-control px-2.5 py-0.5 text-[13px] transition-colors duration-ui ease-out focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent max-sm:min-h-[44px] max-sm:px-3 ${
                  isOpen
                    ? "bg-raised text-ink"
                    : "text-ink-secondary hover:bg-raised hover:text-ink"
                }`}
              >
                {menu.label}
              </button>
            </div>
          );
        })}
      </div>
      {openMenuDef !== undefined &&
        menuAnchor !== null &&
        createPortal(
          <div
            ref={portalRef}
            role="menu"
            aria-label={`${openMenuDef.label} menu`}
            style={{
              position: "fixed",
              left: menuAnchor.left,
              top: menuAnchor.top,
            }}
            className="z-50 min-w-56 rounded-control border border-hairline bg-raised py-1 shadow-[0_8px_32px_rgba(0,0,0,0.55)]"
          >
            {openMenuDef.items.map((item, itemIndex) => {
              const disabled = item.action === undefined;
              return (
                <button
                  key={item.label}
                  type="button"
                  ref={(el) => {
                    menuItemRefs.current[itemIndex] = el;
                  }}
                  role="menuitem"
                  aria-label={item.label}
                  disabled={disabled}
                  title={
                    disabled
                      ? (item.disabledReason ??
                        `Coming soon — Step ${item.step ?? "?"}`)
                      : item.shortcut !== undefined
                        ? `${item.label} (${item.shortcut})`
                        : item.label
                  }
                  onClick={() => {
                    setOpenMenu(null);
                    item.action?.();
                  }}
                  onKeyDown={(event) =>
                    onMenuItemKeyDown(
                      event,
                      menus.indexOf(openMenuDef),
                      itemIndex,
                      openMenuDef,
                    )
                  }
                  className="flex w-full items-center justify-between gap-4 px-3 py-1.5 text-left text-[13px] transition-colors duration-ui ease-out hover:bg-panel focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:text-ink-disabled disabled:hover:bg-transparent"
                >
                  <span>{item.label}</span>
                  {item.shortcut !== undefined && (
                    <kbd className="rounded bg-panel px-1.5 py-0.5 font-mono text-[11px] text-ink-secondary">
                      {item.shortcut}
                    </kbd>
                  )}
                </button>
              );
            })}
          </div>,
          document.body,
        )}
    </>
  );
}
