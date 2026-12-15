import {
  ChartGantt,
  ChartLine,
  CircleHelp,
  CircleUser,
  Ellipsis,
  Inbox,
  LayoutGrid,
  ListOrdered,
  ListTodo,
  type LucideIcon,
  Palette,
  Search,
  SquareKanban,
  Timer,
  TriangleAlert,
  Users,
} from "lucide-react";
import { type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarPin,
  useSidebar,
} from "@/components/ui/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { OVERFLOW_ITEM, useOverflowItems } from "@/hooks/use-overflow-items";
import { PALETTES, paletteOf, readPalette, savePalette } from "./palette-preference.ts";

export interface ViewLink {
  view: string;
  label: string;
  href: string;
  current: boolean;
  go: () => void;
}

const ICONS: Readonly<Record<string, LucideIcon>> = {
  projects: LayoutGrid,
  board: SquareKanban,
  backlog: ListTodo,
  roadmap: ChartGantt,
  analytics: ChartLine,
  sessions: Users,
  review: Inbox,
  sprints: Timer,
  queue: ListOrdered,
};

export interface ViewGroup {
  label: string;
  views: readonly ViewLink[];
}

export interface StoreChoice {
  repositories: readonly string[];
  value: string | undefined;
  fallback: string;
  onChange: (store: string | undefined) => void;
}

export const REFRESH_EVENT = "beads-ui:refresh";

const USAGE_GUIDE =
  "https://github.com/sergeiwallace/beads-ui/blob/main/docs/procedures/web-run.md";

const HEADING_WAIT_MS = 10_000;

export const DESTINATION_HEADING = "app-destination";

export function focusDestination(): HTMLElement | null {
  const main = document.querySelector("main");
  if (!(main instanceof HTMLElement)) return null;
  const focusable = (element: HTMLElement) => {
    if (!element.hasAttribute("tabindex")) element.tabIndex = -1;
    return element;
  };
  const heading = () =>
    document.getElementById(DESTINATION_HEADING) ?? main.querySelector<HTMLElement>("h1");
  const now = heading();
  if (now !== null) return focusable(now);
  const observer = new MutationObserver(() => {
    const arrived = heading();
    if (arrived === null) return;
    observer.disconnect();
    if (document.activeElement === main) focusable(arrived).focus();
  });
  observer.observe(main, { childList: true, subtree: true });
  setTimeout(() => observer.disconnect(), HEADING_WAIT_MS);
  return focusable(main);
}

function StorePicker({ store }: { store: StoreChoice }) {
  return (
    <div className="px-2 pb-1 group-data-[collapsible=icon]:hidden">
      {store.repositories.length === 0 ? (
        <span
          className="app-store block min-w-0 truncate text-sm"
          title="The Beads stores this server reads"
        >
          {store.fallback}
        </span>
      ) : (
        <select
          className="bu-select app-store w-full min-w-0 truncate pointer-coarse:min-h-11"
          aria-label="Store"
          title="The Beads stores this server reads"
          value={store.value ?? ""}
          onChange={(event) => store.onChange(event.target.value || undefined)}
        >
          <option value="">All stores</option>
          {store.repositories.map((repository) => (
            <option key={repository} value={repository}>
              {repository}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

function ViewLinkItem({ entry }: { entry: ViewLink }) {
  const { onNavigate } = useSidebar();
  const Icon = ICONS[entry.view] ?? SquareKanban;
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={entry.current}
        tooltip={entry.label}
        render={
          <a
            href={entry.href}
            aria-current={entry.current ? "page" : undefined}
            onClick={(event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
              event.preventDefault();
              onNavigate();
              entry.go();
            }}
          />
        }
      >
        <Icon aria-hidden="true" />
        <span>{entry.label}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

function ViewLinks({ group }: { group: ViewGroup }) {
  const labelId = useId();
  return (
    <SidebarGroup role="group" aria-labelledby={labelId}>
      <SidebarGroupLabel id={labelId}>{group.label}</SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu>
          {group.views.map((entry) => (
            <ViewLinkItem key={entry.view} entry={entry} />
          ))}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}

export function AppSidebar({
  projects,
  groups,
  store,
}: {
  projects: ViewLink;
  groups: readonly ViewGroup[];
  store: StoreChoice;
}) {
  return (
    <Sidebar collapsible="icon">
      <nav aria-label="Views" className="flex min-h-0 flex-1 flex-col">
        <SidebarHeader>
          <div className="flex h-8 items-center gap-2 px-1.5 font-semibold">
            <img src="./favicon.svg" alt="" className="size-5 shrink-0" />
            <span className="min-w-0 flex-1 truncate group-data-[collapsible=icon]:hidden">
              beads-ui
            </span>
            <SidebarPin className="in-data-[mobile=true]:hidden" />
          </div>
        </SidebarHeader>
        <SidebarContent>
          <SidebarGroup className="pb-0">
            <SidebarMenu>
              <ViewLinkItem entry={projects} />
            </SidebarMenu>
          </SidebarGroup>
          <StorePicker store={store} />
          {groups.map((group) => (
            <ViewLinks key={group.label} group={group} />
          ))}
        </SidebarContent>
      </nav>
    </Sidebar>
  );
}

export interface BarAction {
  id: string;
  bar: ReactNode;
  menu: ReactNode;
}

export function OverflowActions({ actions }: { actions: readonly BarAction[] }) {
  const { row, hidden } = useOverflowItems(actions.map((action) => action.id));
  const overflowed = actions.filter((action) => hidden.has(action.id));
  const rowElement = useRef<HTMLDivElement | null>(null);
  const more = useRef<HTMLButtonElement | null>(null);
  const lastFocused = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    const active = document.activeElement;
    const lost = active === null || active === document.body;
    const moved = [...hidden].some((id) => {
      const item = rowElement.current?.querySelector(`[${OVERFLOW_ITEM}="${CSS.escape(id)}"]`);
      return item?.contains(active) === true || (lost && lastFocused.current === id);
    });
    if (!moved) return;
    lastFocused.current = undefined;
    more.current?.focus();
  }, [hidden]);
  return (
    <>
      <div
        ref={(node) => {
          rowElement.current = node;
          row(node);
        }}
        className="flex h-(--bar-control) min-w-0 flex-1 flex-row-reverse flex-wrap content-start items-center gap-2 overflow-hidden"
      >
        {actions.map((action) => {
          const out = hidden.has(action.id);
          return (
            <div
              key={action.id}
              {...{ [OVERFLOW_ITEM]: action.id }}
              data-overflowed={out ? "" : undefined}
              aria-hidden={out ? true : undefined}
              inert={out}
              className="flex h-(--bar-control) shrink-0 items-center data-overflowed:invisible"
              onFocus={() => {
                lastFocused.current = action.id;
              }}
              onBlur={(event) => {
                if (event.relatedTarget !== null) lastFocused.current = undefined;
              }}
            >
              {action.bar}
            </div>
          );
        })}
      </div>
      {overflowed.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger
            ref={more}
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="More"
                className="pointer-coarse:size-11"
              />
            }
          >
            <Ellipsis aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-auto min-w-48">
            {overflowed.map((action) => (
              <DropdownMenuGroup key={action.id}>{action.menu}</DropdownMenuGroup>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </>
  );
}

export function useAppearanceChoices(): ReactNode {
  const [palette, setPalette] = useState(readPalette);
  return (
    <DropdownMenuRadioGroup
      aria-label="Appearance"
      value={palette}
      onValueChange={(value) => {
        const next = paletteOf(value);
        setPalette(next);
        savePalette(next);
      }}
    >
      {PALETTES.map(({ id, label }) => (
        <DropdownMenuRadioItem key={id} value={id}>
          {label}
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  );
}

export function SearchButton({ onOpen }: { onOpen: (query: string) => void }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="outline"
            size="sm"
            aria-keyshortcuts="Control+K Meta+K"
            className="shrink-0 justify-start text-muted-foreground pointer-coarse:min-h-11 pointer-coarse:min-w-11 @3xl/bar:min-w-56"
            onClick={() => onOpen("")}
            onKeyDown={(event) => {
              if (event.key.length !== 1 || event.key === " ") return;
              if (event.ctrlKey || event.metaKey || event.altKey) return;
              event.preventDefault();
              onOpen(event.key);
            }}
          />
        }
      >
        <Search aria-hidden="true" />
        <span className="sr-only @3xl/bar:not-sr-only @3xl/bar:flex-1 @3xl/bar:text-left">
          Search
        </span>
        <kbd className="hidden font-mono text-xs @3xl/bar:inline">Ctrl K</kbd>
      </TooltipTrigger>
      <TooltipContent>Search views, stores, issues and commands (Ctrl K)</TooltipContent>
    </Tooltip>
  );
}

export function AccountMenu({
  appearance,
  onSearch,
  shortcut,
}: {
  appearance: ReactNode;
  onSearch: () => void;
  shortcut: { label: string; run: () => void };
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Account"
            className="shrink-0 pointer-coarse:size-11"
          />
        }
      >
        <CircleUser aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" aria-label="Account" className="w-auto min-w-56">
        <DropdownMenuGroup>
          <DropdownMenuLabel>No sign-in: your tailnet controls access</DropdownMenuLabel>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <Palette aria-hidden="true" />
            Appearance
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent side="left">{appearance}</DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <CircleHelp aria-hidden="true" />
            Help
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent side="left">
            <DropdownMenuItem onClick={onSearch}>
              Search and commands
              <DropdownMenuShortcut>Ctrl K</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={shortcut.run}>{shortcut.label}</DropdownMenuItem>
            <DropdownMenuItem render={<a href={USAGE_GUIDE} target="_blank" rel="noreferrer" />}>
              Usage guide
            </DropdownMenuItem>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function StaleNotice({ text }: { text: string }) {
  return (
    <span
      className="app-stale flex min-w-0 shrink items-center gap-1 text-xs text-muted-foreground"
      role="status"
      title={text}
    >
      <TriangleAlert aria-hidden="true" className="size-4 shrink-0 text-(--bu-warning)" />
      <span className="sr-only @5xl/bar:not-sr-only @5xl/bar:truncate">{text}</span>
    </span>
  );
}
