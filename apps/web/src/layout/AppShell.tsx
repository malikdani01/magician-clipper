import { useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import {
  CalendarDays,
  CreditCard,
  Crown,
  Download,
  HelpCircle,
  History,
  Keyboard,
  LayoutDashboard,
  LayoutTemplate,
  Link2,
  ListVideo,
  LogOut,
  Menu,
  Moon,
  Music,
  Scissors,
  Settings,
  Sparkles,
  Sun,
  Video,
  Wand2,
  WandSparkles,
} from 'lucide-react'
import { NotificationsBell } from '../components/NotificationsBell'
import { PlatformProvider, usePlatform, type PlatformPages } from '../lib/platform'
import { useAuth } from '../state/auth'
import { usePreferences } from '../state/preferences'
import type { TranslationKey } from '../lib/i18n'

// Round 5 (2026-12-04, §17 items 21–25): the five Studio Editor
// pages carry a plain `label` instead of a `labelKey` — no i18n
// keys exist for them (lib files are not edited in this round),
// so the sidebar renders the label as-is.
const NAV_ITEMS: {
  to: string
  labelKey?: TranslationKey
  label?: string
  icon: typeof LayoutDashboard
  end?: boolean
}[] = [
  { to: '/', labelKey: 'navDashboard', icon: LayoutDashboard, end: true },
  // Batch 9 (2026-11-25): the wizard is the only creation flow and
  // /jobs — labelled "My Projects" — is the only list. The old
  // /create, /projects, /jobs/new and /captions entries were removed
  // here; their routes redirect to /clipper, /jobs or /settings.
  { to: '/clipper', labelKey: 'navAiClipper', icon: Wand2 },
  { to: '/jobs', labelKey: 'navMyProjects', icon: ListVideo },
  // Batch 18 (2026-11-28): posting schedule — the queue for
  // scheduled posts (scheduling only, no auto-posting).
  { to: '/schedule', labelKey: 'navPostingSchedule', icon: CalendarDays },
  // Hidden 2026-12-02 at the user's request — sidebar entries for
  // Channel Watches, Templates, Stock Library, Voices, Avatars and
  // Brand Kit. Routes stay live (reachable by URL); only the
  // navigation links are hidden. Uncomment to bring one back.
  // Batch 25 (2026-12-01): channel watches — auto-create a job
  // when a watched channel uploads a new video.
  // { to: '/channel-watches', labelKey: 'navChannelWatches', icon: Eye },
  // Batch 26 (2026-12-01): connected accounts — TikTok /
  // Instagram via OAuth, for posting from the queue.
  { to: '/accounts', labelKey: 'navConnectedAccounts', icon: Link2 },
  // Restored 2026-12-03 — Studio Editor rebuilt (CapCut-style:
  // timeline, split, text, stickers, PIP, effects, ratio, real
  // export). It was hidden 2026-12-03 because it did not work yet.
  { to: '/editor', labelKey: 'navStudioEditor', icon: Scissors },
  // Round 5 (2026-12-04): Studio Editor pages, next to the editor.
  { to: '/editor/templates', label: 'Editor Templates', icon: LayoutTemplate },
  { to: '/editor/effects', label: 'Effects Store', icon: Sparkles },
  { to: '/editor/audio-library', label: 'Audio Library', icon: Music },
  { to: '/editor/export-presets', label: 'Export Presets', icon: Download },
  { to: '/editor/shortcuts', label: 'Editor Shortcuts', icon: Keyboard },
  { to: '/library', labelKey: 'navVideoLibrary', icon: Video },
  // Batch 21: templates library + stock library (licensed music +
  // stock clips) — next to the Video Library, same section.
  // { to: '/templates', labelKey: 'navTemplates', icon: Bookmark },
  // { to: '/stock-library', labelKey: 'navStockLibrary', icon: Clapperboard },
  // Batch 22: voices — cloned voices library + TTS picker.
  // { to: '/voices', labelKey: 'navVoices', icon: Mic },
  // Batch 23: avatars — AI presenter avatars.
  // { to: '/avatars', labelKey: 'navAvatars', icon: Bot },
  // { to: '/brand-kit', labelKey: 'navBrandKit', icon: Palette },
  { to: '/exports', labelKey: 'navExportHistory', icon: History },
  { to: '/usage', labelKey: 'navUsageCredits', icon: CreditCard },
  // Batch 11: plans (current plan, limits, upgrade requests).
  { to: '/plans', labelKey: 'navPlans', icon: Crown },
  // Hidden 2026-12-03 at the user's request — Workspaces, API Keys
  // and Webhooks are developer/team features, not for regular users.
  // Routes stay live (reachable by URL); only the navigation links
  // are hidden. Uncomment to bring one back.
  // Batch 23: workspaces — shared team spaces (after Plans, before Settings).
  // { to: '/workspaces', labelKey: 'navWorkspaces', icon: Users },
  // Batch 22: API keys, webhooks and cloud storage moved out of
  // Settings into their own pages.
  // { to: '/api', labelKey: 'navApiKeys', icon: KeyRound },
  // { to: '/webhooks', labelKey: 'navWebhooks', icon: Webhook },
  // Hidden 2026-12-03 at the user's request — Cloud Storage config
  // (R2/S3 keys) is owner work; it moved to the admin panel
  // (/admin/cloud-storage). The old /cloud-storage route stays live
  // by direct URL; only the navigation link is hidden.
  // { to: '/cloud-storage', labelKey: 'navCloudStorage', icon: Cloud },
  { to: '/settings', labelKey: 'navSettings', icon: Settings },
  { to: '/help', labelKey: 'navHelpSupport', icon: HelpCircle },
] as const

  // User rule (2026-11-30): NO admin entry in the user sidebar at all.
  // Admin features live only in /admin, reached via the login redirect
  // (Login.tsx / AuthGoogleCallback.tsx) or a direct URL. The /admin
  // route itself stays guarded by AdminLayout + the server 'admin'
  // middleware, so this is navigation only, never the enforcement.

function Sidebar({ mobileOpen, onClose }: { mobileOpen: boolean; onClose: () => void }) {
  const { user, loading, logout } = useAuth()
  const navigate = useNavigate()
  const { t } = usePreferences()
  const { platform, loading: platformLoading } = usePlatform()
  const navItems = NAV_ITEMS
  // Batch 10 (2026-11-25): platform gating — hide the pages the
  // admin turned off. Dashboard, AI Clipper, My Projects and
  // Settings are never hidden. While the platform payload is still
  // loading (or unavailable), show everything — never flash-hide.
  const PAGE_KEYS: Record<string, keyof PlatformPages> = {
    '/editor': 'editor',
    '/library': 'library',
    '/brand-kit': 'brand_kit',
    '/exports': 'exports',
    '/usage': 'usage',
    '/help': 'help',
  }
  const visibleNavItems =
    platformLoading || !platform
      ? navItems
      : navItems.filter((item) => {
          const key = PAGE_KEYS[item.to]
          return !key || platform.pages[key]
        })
  // While the stored session is still being verified, show a loading
  // state — never the guest UI. Rendering "Guest User" + Sign in /
  // Register for a signed-in user (even for a second) is the flash
  // the audit caught on every page.
  const initial = loading ? '…' : (user?.name ?? 'G').trim().charAt(0).toUpperCase() || 'G'

  return (
    <>
      {mobileOpen ? (
        <div
          className="fixed inset-0 z-30 bg-black/60 md:hidden"
          onClick={onClose}
          aria-hidden="true"
        />
      ) : null}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-64 shrink-0 flex-col border-r border-ink-border bg-ink-panel backdrop-blur-xl transition-transform duration-200 ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full'
        } md:static md:translate-x-0`}
      >
      <Link to="/" onClick={onClose} className="group flex items-center gap-3 px-5 pb-2 pt-5">
        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-[#7c3aed] via-[#d946ef] to-[#22d3ee] text-white shadow-aurora ring-1 ring-gold/50 transition-transform duration-200 group-hover:scale-105">
          <WandSparkles className="h-5 w-5" />
        </span>
        <span className="leading-tight">
          <span className="gold-text block font-display text-base font-bold">Magician</span>
          <span className="block text-base font-bold text-brand-light">Clipper</span>
        </span>
      </Link>

      <nav className="mt-4 flex-1 space-y-1 overflow-y-auto px-3 pb-4">
        {visibleNavItems.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={'end' in item && item.end}
            onClick={onClose}
            className={({ isActive }) =>
              `flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-all duration-200 ${
                isActive
                  ? 'bg-gradient-to-r from-[#7c3aed] via-[#c026d3] to-[#0891b2] text-white shadow-aurora [box-shadow:inset_3px_0_0_var(--color-gold),0_8px_32px_rgba(124,58,237,0.35),0_0_24px_rgba(217,70,239,0.18)]'
                  : 'text-[var(--color-text-muted)] hover:bg-white/5 hover:text-white'
              }`
            }
          >
            <item.icon className="h-4 w-4 shrink-0" />
            {item.label ?? (item.labelKey ? t(item.labelKey) : '')}
          </NavLink>
        ))}
      </nav>

      <div className="border-t border-ink-border p-4">
        {loading ? (
          <p className="text-sm text-[var(--color-text-muted)]">Checking sign-in…</p>
        ) : (
          <>
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-brand-light to-brand-dark text-sm font-bold text-white ring-1 ring-gold/40">
                {initial}
              </span>
              <span className="min-w-0 leading-tight">
                <span className="block truncate text-sm font-semibold text-white">
                  {user?.name ?? t('guestUser')}
                </span>
                <span className="block truncate text-xs capitalize text-[var(--color-text-muted)]">
                  {user ? `${user.plan} Plan` : 'Free Plan · not signed in'}
                </span>
              </span>
            </div>
            {user ? (
              <>
                <Link
                  to="/settings"
                  className="btn-ghost mt-3 block px-3 py-2 text-center text-xs font-medium"
                >
                  {t('accountSettings')}
                </Link>
                {/* Log out (2026-11-26): a signed-in user had NO way
                    to sign out anywhere in the panel — the backend
                    POST /auth/logout and the auth-context logout()
                    existed, but no button called them. This button
                    (and the one on Settings → Profile) fixes that. */}
                <button
                  type="button"
                  onClick={() => {
                    logout()
                    navigate('/login')
                  }}
                  className="btn-ghost mt-2 flex w-full items-center justify-center gap-2 px-3 py-2 text-xs font-medium"
                >
                  <LogOut className="h-4 w-4" />
                  {t('logOut')}
                </button>
              </>
            ) : (
              <div className="mt-3 flex gap-2">
                <Link
                  to="/login"
                  className="flex-1 rounded-xl btn-aurora px-3 py-2 text-center text-xs font-semibold text-white"
                >
                  {t('signIn')}
                </Link>
                <Link
                  to="/register"
                  className="btn-ghost flex-1 px-3 py-2 text-center text-xs font-medium"
                >
                  {t('register')}
                </Link>
              </div>
            )}
          </>
        )}
      </div>
      </aside>
    </>
  )
}

function TopBar({ onMenuClick }: { onMenuClick: () => void }) {
  const { user, loading } = useAuth()
  const { theme, language, setTheme, setLanguage, t } = usePreferences()
  const initial = loading ? '…' : (user?.name ?? 'G').trim().charAt(0).toUpperCase() || 'G'

  return (
    <header className="relative z-30 flex h-16 shrink-0 items-center gap-4 border-b border-ink-border bg-ink-panel px-6 backdrop-blur-xl">
      <button
        type="button"
        onClick={onMenuClick}
        aria-label="Open menu"
        className="btn-icon flex h-10 w-10 shrink-0 items-center justify-center md:hidden"
      >
        <Menu className="h-5 w-5" />
      </button>
      {/*
        Batch 9 (2026-11-25): the header search filtered the hidden
        /projects list only (useProjectSearch) — removed with that page.
        The Jobs page has its own search; nothing here filters a
        hidden page any more.
      */}

      <div className="ml-auto flex items-center gap-3">
        {/* Batch 5: theme + language toggles (persisted per user). */}
        <button
          type="button"
          onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
          aria-label={theme === 'dark' ? t('themeToggleLight') : t('themeToggleDark')}
          title={theme === 'dark' ? t('themeToggleLight') : t('themeToggleDark')}
          className="btn-icon flex h-10 w-10 items-center justify-center"
        >
          {theme === 'dark' ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
        </button>
        <button
          type="button"
          onClick={() => setLanguage(language === 'en' ? 'ur' : 'en')}
          aria-label={t('languageToggle')}
          title={t('languageToggle')}
          className="btn-icon flex h-10 items-center justify-center px-3 text-xs font-bold"
        >
          {language === 'en' ? 'UR' : 'EN'}
        </button>
        <Link
          to="/usage"
          title="Upgrades are not enabled — billing does not exist yet"
          className="btn-aurora hidden items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-white transition-colors sm:flex"
        >
          <Wand2 className="h-4 w-4" />
          {t('upgradePlan')}
        </Link>
        <NotificationsBell />
        <Link
          to="/settings"
          aria-label="Account settings"
          title={loading ? 'Checking sign-in…' : user ? `${user.name} — ${user.plan} plan` : 'Not signed in — open settings'}
          className="flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-brand-light to-brand-dark text-sm font-bold text-white ring-1 ring-gold/50 transition-transform duration-200 hover:scale-105"
        >
          {initial}
        </Link>
      </div>
    </header>
  )
}

export function AppShell() {
  return (
    <PlatformProvider>
      <AppShellInner />
    </PlatformProvider>
  )
}

function AppShellInner() {
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const location = useLocation()
  const { platform } = usePlatform()
  const maintenanceOn = platform?.maintenance.enabled === true
  const maintenanceMessage =
    platform?.maintenance.message ||
    'Magician Clipper is under maintenance — please check back soon.'
  return (
    <div className="relative flex h-full">
      <div className="aurora-mesh" aria-hidden="true" />
      <Sidebar mobileOpen={mobileNavOpen} onClose={() => setMobileNavOpen(false)} />
      <div className="relative z-10 flex min-w-0 flex-1 flex-col">
        <TopBar onMenuClick={() => setMobileNavOpen(true)} />
        {maintenanceOn ? (
          <div
            role="alert"
            className="border-b border-amber-400/40 bg-amber-400/10 px-6 py-3 text-sm font-medium text-amber-200"
          >
            {maintenanceMessage}
          </div>
        ) : null}
        <main key={location.pathname} className="animate-page-in flex-1 overflow-y-auto p-6">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
