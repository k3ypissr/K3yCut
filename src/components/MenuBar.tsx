import { useEffect, useRef, useState } from "react";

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
 */
export default function MenuBar({ menus }: MenuBarProps) {
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const menuButtonRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const menuItemRefs = useRef<(HTMLButtonElement | null)[]>([]);

  useEffect(() => {
    if (openMenu === null) return;
    const onPointerDown = (event: MouseEvent) => {
      if (
        barRef.current !== null &&
        !barRef.current.contains(event.target as Node)
      ) {
        setOpenMenu(null);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenMenu(null);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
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

  const openAndFocus = (menuLabel: string) => {
    setOpenMenu(menuLabel);
    focusFirstMenuItem(menuLabel);
  };

  const onMenuButtonKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    index: number,
    menu: MenuDef,
  ) => {
    if (event.key === "ArrowRight") {
      event.preventDefault();
      const next = (index + 1) % menus.length;
      focusMenuButton(next);
      if (openMenu !== null) setOpenMenu(menus[next]?.label ?? null);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      const prev = (index - 1 + menus.length) % menus.length;
      focusMenuButton(prev);
      if (openMenu !== null) setOpenMenu(menus[prev]?.label ?? null);
    } else if (
      event.key === "ArrowDown" ||
      event.key === "Enter" ||
      event.key === " "
    ) {
      event.preventDefault();
      openAndFocus(menu.label);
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

  return (
    <div
      ref={barRef}
      // Fix round 7: on phone widths the menus wrap onto a second
      // row instead of running off the right edge (at 360px the bar
      // was 468px wide). Desktop unchanged: flex-wrap only below
      // the sm breakpoint, and the dropdowns are absolutely
      // positioned so wrapping does not clip them.
      className="flex h-8 shrink-0 items-center gap-0.5 border-b border-hairline bg-panel px-2 max-sm:h-auto max-sm:flex-wrap max-sm:py-1"
      role="menubar"
      aria-label="Application menu"
    >
      {menus.map((menu, menuIndex) => {
        const isOpen = openMenu === menu.label;
        return (
          <div key={menu.label} className="relative">
            <button
              type="button"
              ref={(el) => {
                menuButtonRefs.current[menuIndex] = el;
              }}
              role="menuitem"
              aria-haspopup="true"
              aria-expanded={isOpen}
              onClick={() => setOpenMenu(isOpen ? null : menu.label)}
              onKeyDown={(event) => onMenuButtonKeyDown(event, menuIndex, menu)}
              className={`rounded-control px-2.5 py-0.5 text-[13px] transition-colors duration-ui ease-out focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${
                isOpen
                  ? "bg-raised text-ink"
                  : "text-ink-secondary hover:bg-raised hover:text-ink"
              }`}
            >
              {menu.label}
            </button>
            {isOpen && (
              <div
                role="menu"
                aria-label={`${menu.label} menu`}
                className="absolute left-0 top-full z-50 mt-1 min-w-56 rounded-control border border-hairline bg-raised py-1 shadow-[0_8px_32px_rgba(0,0,0,0.55)]"
              >
                {menu.items.map((item, itemIndex) => {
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
                        onMenuItemKeyDown(event, menuIndex, itemIndex, menu)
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
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
