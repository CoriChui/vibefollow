/**
 * IconRail — left-side primary navigation. Starts at 48px wide showing
 * icons only; clicking any icon expands the rail to 224px and reveals
 * labels next to each icon. Clicking outside the rail (or pressing
 * Escape) collapses it back. Hovering an icon while collapsed shows a
 * fast Radix tooltip (120ms delay).
 *
 * Icons are from `lucide-react` — a single coherent set with
 * consistent stroke weights and a permissive ISC licence; keeps the
 * surface looking production-grade against the mid-century shell. The
 * old text glyphs (◧ ☰ ✉ ◉ ⌭ ⊟ ⚙ ?) were ambiguous and rendered
 * differently across operating systems.
 *
 * Tooltip delay is 120ms — close enough to feel instant without
 * firing on every cursor sweep. The component wraps itself in a
 * `TooltipProvider` so the rail is self-contained and isolated tests
 * don't need to know about Radix wiring.
 *
 * Mobile (<md) is unchanged — MobileTopBar + MobileDrawer own the
 * small-viewport surface; this rail is hidden below md.
 */

import { useCallback, useEffect, useRef, useState, type ComponentType } from 'react';
import { Link, NavLink } from 'react-router';
import {
  CreditCard,
  HelpCircle,
  Home,
  Inbox,
  ListChecks,
  Settings as SettingsIcon,
  UserCog,
  Users as UsersIcon,
  Wrench,
  type LucideProps,
} from 'lucide-react';
import { cn } from '../lib/utils';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from './ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './ui/tooltip';

const DOCS_URL = 'https://docs.vibefollow.com';

type IconComponent = ComponentType<LucideProps>;

interface RailItem {
  to: string;
  label: string;
  Icon: IconComponent;
  /** Optional external href (overrides `to`); opens in a new tab. */
  href?: string;
}

// Operational nav. Analytics was retired from the icon rail on
// 2026-05-21 — the analytics body now lives as a collapsible section
// on the home page; one fewer route, one fewer rail slot.
const OPERATIONAL_RAIL: RailItem[] = [
  { to: '/projects/dashboard', label: 'Home', Icon: Home },
  { to: '/projects/queue', label: 'Queue', Icon: ListChecks },
  { to: '/projects/replies', label: 'Inbox', Icon: Inbox },
  { to: '/projects/users', label: 'Users', Icon: UsersIcon },
];

const ACCOUNT_RAIL: RailItem[] = [
  { to: '/projects/billing', label: 'Billing', Icon: CreditCard },
  { to: '/projects/settings', label: 'Settings', Icon: SettingsIcon },
  { to: '#docs', label: 'Documentation', Icon: HelpCircle, href: DOCS_URL },
];

interface Props {
  projectInitial: string;
  isAdmin: boolean;
  /** Two-letter initials for the founder avatar at the bottom. */
  userInitials: string;
  /** Tooltipped display name on the avatar (e.g. "Konstantin Tsoy" or email). */
  userName: string | null;
  onLogout: () => void;
}

export function IconRail({ projectInitial, isAdmin, userInitials, userName, onLogout }: Props) {
  const [expanded, setExpanded] = useState(false);
  const railRef = useRef<HTMLElement | null>(null);

  // Collapse on outside-click and Escape. Click-inside is identified
  // by ref containment; the listener is attached only while expanded
  // so the idle path stays free of document-level handlers.
  useEffect(() => {
    if (!expanded) return;
    const handlePointer = (e: MouseEvent) => {
      const el = railRef.current;
      if (!el) return;
      if (el.contains(e.target as Node)) return;
      setExpanded(false);
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpanded(false);
    };
    document.addEventListener('mousedown', handlePointer);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handlePointer);
      document.removeEventListener('keydown', handleKey);
    };
  }, [expanded]);

  // Publish the current rail width as a CSS variable on the document
  // root so the floating chat dock can track it and animate to keep a
  // constant gap from the rail's right edge. Done with a CSS var
  // rather than a React context so the value is available to any
  // styled element without prop-drilling. Reset to 0 on unmount so a
  // route change away from DashboardLayout doesn't leave the var
  // pointing at a stale 14rem.
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--sidebar-w', expanded ? '14rem' : '3.5rem');
    return () => {
      root.style.removeProperty('--sidebar-w');
    };
  }, [expanded]);

  const onItemClick = useCallback(() => {
    // Tapping any item expands the rail so the founder can see the
    // labels next to the icons (and confirm where they just
    // navigated). The rail collapses again on outside-click.
    setExpanded(true);
  }, []);

  return (
    <TooltipProvider>
      <aside
        ref={railRef}
        aria-label="Primary navigation"
        data-state={expanded ? 'expanded' : 'collapsed'}
        className={cn(
          'hidden md:flex flex-none border-r-[1.5px] border-charcoal bg-cream h-[100dvh] sticky top-0 flex-col',
          'transition-[width] duration-150 ease-out overflow-hidden',
          expanded ? 'w-56' : 'w-14',
        )}
      >
        {/* Top zone — project switcher avatar */}
        <div
          className={cn(
            'pt-4 pb-3 border-b-[1.5px] border-charcoal w-full flex items-center',
            expanded ? 'px-3 gap-3' : 'justify-center',
          )}
        >
          <Tooltip>
            <TooltipTrigger asChild>
              <Link
                to="/projects"
                aria-label="Switch project"
                onClick={onItemClick}
                className={cn(
                  'flex-none rounded-full border-[1.5px] border-charcoal bg-orange text-cream grid place-items-center font-serif font-bold no-underline',
                  expanded ? 'w-8 h-8 text-[12px]' : 'w-10 h-10 text-[14px]',
                )}
              >
                {projectInitial}
              </Link>
            </TooltipTrigger>
            {!expanded && <TooltipContent side="right">Switch project</TooltipContent>}
          </Tooltip>
          {expanded && (
            <span className="font-mono text-[11px] uppercase tracking-wide text-charcoal-soft truncate">
              Switch project
            </span>
          )}
        </div>

        {/* Middle zone — operational nav. flex-1 + min-h-0 anchors the bottom group. */}
        <nav
          className={cn(
            'flex-1 min-h-0 overflow-y-auto py-4 flex flex-col w-full',
            expanded ? 'items-stretch gap-2' : 'items-center gap-4',
          )}
          aria-label="Dashboard navigation"
        >
          {OPERATIONAL_RAIL.map((item) => (
            <RailLink key={item.to} item={item} expanded={expanded} onActivate={onItemClick} />
          ))}
        </nav>

        {/* Bottom zone — account + admin */}
        <div
          className={cn(
            'flex-none border-t-[1.5px] border-charcoal w-full py-4 flex flex-col',
            expanded ? 'items-stretch gap-2' : 'items-center gap-4',
          )}
        >
          {ACCOUNT_RAIL.map((item) => (
            <RailLink key={item.to} item={item} expanded={expanded} onActivate={onItemClick} />
          ))}

          {isAdmin && (
            <>
              <RailLink
                item={{ to: '/admin/cogs', label: 'Admin · COGS', Icon: Wrench }}
                expanded={expanded}
                onActivate={onItemClick}
              />
              <RailLink
                item={{ to: '/admin/users', label: 'Admin · Users', Icon: UserCog }}
                expanded={expanded}
                onActivate={onItemClick}
              />
            </>
          )}

          {/* Founder avatar + account dropdown. The dropdown trigger is
            its own affordance — we don't want it to share the rail's
            click-to-expand behaviour, otherwise the sign-out menu
            would also toggle the rail. */}
          <div className={cn('mt-1 flex items-center', expanded ? 'px-3 gap-3' : 'justify-center')}>
            <DropdownMenu>
              <Tooltip>
                <TooltipTrigger asChild>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      aria-label="Account menu"
                      className={cn(
                        'flex-none rounded-full border-[1.5px] border-charcoal bg-teal grid place-items-center font-serif text-cream font-bold hover:opacity-90 transition-opacity',
                        expanded ? 'w-8 h-8 text-[12px]' : 'w-10 h-10 text-[12px]',
                      )}
                    >
                      {userInitials}
                    </button>
                  </DropdownMenuTrigger>
                </TooltipTrigger>
                {!expanded && <TooltipContent side="right">{userName ?? 'Account'}</TooltipContent>}
              </Tooltip>
              <DropdownMenuContent align="end" side="right">
                <DropdownMenuItem onSelect={onLogout}>Sign out</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            {expanded && (
              <span className="font-mono text-[11px] uppercase tracking-wide text-charcoal-soft truncate">
                {userName ?? 'Account'}
              </span>
            )}
          </div>
        </div>
      </aside>
    </TooltipProvider>
  );
}

interface RailLinkProps {
  item: RailItem;
  expanded: boolean;
  onActivate: () => void;
}

function RailLink({ item, expanded, onActivate }: RailLinkProps) {
  const { Icon, label } = item;

  const baseClass = (isActive: boolean): string =>
    cn(
      'flex items-center rounded-pill transition-colors no-underline',
      // Collapsed: 48×48 hit-target, big icons, nav's `items-center`
      //   does horizontal centering (so the 1.5px right border doesn't
      //   nudge icons off-axis).
      // Expanded: tighter row height; label hangs off the right of the icon.
      expanded ? 'h-10 mx-2 px-2.5 gap-3 justify-start' : 'h-12 w-12 justify-center',
      isActive
        ? 'bg-charcoal text-cream'
        : 'text-charcoal-soft hover:bg-cream-warm hover:text-charcoal',
    );

  const iconNode = (
    <Icon
      className={cn('flex-none', expanded ? 'w-[22px] h-[22px]' : 'w-[26px] h-[26px]')}
      strokeWidth={1.75}
    />
  );

  const labelNode = expanded && (
    <span className="font-mono text-[12px] tracking-wide truncate">{label}</span>
  );

  // External link → <a>; internal route → <NavLink>. Tooltip only
  // renders when collapsed (when expanded the label is already visible).
  const content = item.href ? (
    <a
      href={item.href}
      target="_blank"
      rel="noopener"
      aria-label={label}
      onClick={onActivate}
      className={baseClass(false)}
    >
      {iconNode}
      {labelNode}
    </a>
  ) : (
    <NavLink
      to={item.to}
      aria-label={label}
      onClick={onActivate}
      className={({ isActive }) => baseClass(isActive)}
    >
      {iconNode}
      {labelNode}
    </NavLink>
  );

  if (expanded) return content;

  return (
    <Tooltip>
      <TooltipTrigger asChild>{content}</TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}
