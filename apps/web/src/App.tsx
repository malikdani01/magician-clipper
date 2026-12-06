import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { AdminLayout } from './layout/AdminLayout'
import { AppShell } from './layout/AppShell'
import { PlatformProvider } from './lib/platform'
import { AuthProvider } from './state/auth'
import { PreferencesProvider } from './state/preferences'
import { ProjectProvider } from './state/projects'
import { AuthGoogleCallbackPage } from './pages/AuthGoogleCallback'
import { BrandKitPage } from './pages/BrandKit'
import { ClipperPage } from './pages/Clipper'
import { DashboardPage } from './pages/Dashboard'
import { EditorPage } from './pages/Editor'
import { EditorAudioLibraryPage } from './pages/EditorAudioLibrary'
import { EditorEffectsPage } from './pages/EditorEffects'
import { EditorExportPresetsPage } from './pages/EditorExportPresets'
import { EditorShortcutsPage } from './pages/EditorShortcuts'
import { EditorTemplatesPage } from './pages/EditorTemplates'
import { ExportsPage } from './pages/Exports'
import { HelpPage } from './pages/Help'
import { JobDetailPage } from './pages/JobDetail'
import { ChannelWatchesPage } from './pages/ChannelWatches'
import { ConnectedAccountsPage } from './pages/ConnectedAccounts'
import { JobsPage } from './pages/Jobs'
import { LibraryPage } from './pages/Library'
import { InstallPrompt } from './components/InstallPrompt'
import { NotificationPrompt } from './components/NotificationPrompt'
import { LoginPage } from './pages/Login'
import { NotFoundPage } from './pages/NotFound'
import { PlansPage } from './pages/Plans'
import { PostingSchedulePage } from './pages/PostingSchedule'
import { RegisterPage } from './pages/Register'
import { SettingsPage } from './pages/Settings'
import { StockLibraryPage } from './pages/StockLibrary'
import { TemplatesPage } from './pages/Templates'
import { UsagePage } from './pages/Usage'
import { AdminDashboardPage, AdminGenericPage, AdminSettingsPage } from './pages/admin/AdminPages'
import { ApiKeysPage } from './pages/ApiKeys'
import { AvatarsPage } from './pages/Avatars'
import { CloudStoragePage } from './pages/CloudStorage'
import { VoicesPage } from './pages/Voices'
import { WebhooksPage } from './pages/Webhooks'
import { WorkspacesPage } from './pages/Workspaces'
import { AdminPlansPage, AdminPlanRequestsPage } from './pages/admin/AdminPlans'
import { AdminClipsPage, AdminFailedJobsPage, AdminJobsPage, AdminProjectsPage, AdminUserDetailPage, AdminUsersPage } from './pages/admin/AdminUsers'
import { AdminPlatformPage } from './pages/admin/AdminPlatform'
import { AdminLogsPage, AdminMonitorPage, AdminNotificationsPage, AdminReportsPage } from './pages/admin/AdminSystem'

/**
 * Batch 9 (2026-11-25): the hidden creation/list pages redirect to
 * their replacements, preserving the query string so old bookmarks
 * keep working — /jobs/new?clone=12 lands in the wizard with the
 * clone loaded, ?source=link&url=… lands with the link pre-filled.
 * The components themselves were deleted; only these redirects remain.
 */
function RedirectToClipper() {
  const { search } = useLocation()
  return <Navigate to={{ pathname: '/clipper', search }} replace />
}

export function App() {
  return (
    <BrowserRouter>
      <ProjectProvider>
        <AuthProvider>
          <PreferencesProvider>
            <Routes>
              {/* Auth pages — outside the app shell (no sidebar). */}
              <Route path="login" element={<LoginPage />} />
              <Route path="register" element={<RegisterPage />} />
              {/* Batch 11: Google sign-in landing page (token/error in the query string). */}
              <Route path="auth/google/callback" element={<AuthGoogleCallbackPage />} />

              {/* User panel */}
              <Route element={<AppShell />}>
                <Route index element={<DashboardPage />} />
                <Route path="create" element={<Navigate to="/clipper" replace />} />
                <Route path="projects" element={<Navigate to="/jobs" replace />} />
                <Route path="library" element={<LibraryPage />} />
                {/* Batch 21: templates library + stock library. */}
                <Route path="templates" element={<TemplatesPage />} />
                <Route path="stock-library" element={<StockLibraryPage />} />
                {/* Batch 22: voices — cloned voices library + TTS picker. */}
                <Route path="voices" element={<VoicesPage />} />
                {/* Batch 23: avatars — AI presenter avatars. */}
                <Route path="avatars" element={<AvatarsPage />} />
                <Route path="clipper" element={<ClipperPage />} />
                <Route path="jobs" element={<JobsPage />} />
                <Route path="jobs/new" element={<RedirectToClipper />} />
                <Route path="jobs/:id" element={<JobDetailPage />} />
                {/* Batch 18: posting schedule — the queue for
                    scheduled posts (scheduling only, no auto-posting). */}
                <Route path="schedule" element={<PostingSchedulePage />} />
                {/* Batch 25: channel watches — auto-create a job when
                    a watched channel uploads a new video. */}
                <Route path="channel-watches" element={<ChannelWatchesPage />} />
                {/* Batch 26: connected accounts — TikTok / Instagram
                    via OAuth, for posting from the queue. */}
                <Route path="accounts" element={<ConnectedAccountsPage />} />
                <Route path="editor" element={<EditorPage />} />
                {/* Round 5 (2026-12-04, §17 items 21–25): Studio Editor
                    standalone pages — templates, effects, audio, export
                    presets, shortcuts. Each hands off to /editor via a
                    localStorage pending key. */}
                <Route path="editor/templates" element={<EditorTemplatesPage />} />
                <Route path="editor/effects" element={<EditorEffectsPage />} />
                <Route path="editor/audio-library" element={<EditorAudioLibraryPage />} />
                <Route path="editor/export-presets" element={<EditorExportPresetsPage />} />
                <Route path="editor/shortcuts" element={<EditorShortcutsPage />} />
                <Route path="captions" element={<Navigate to="/settings" replace />} />
                <Route path="brand-kit" element={<BrandKitPage />} />
                <Route path="exports" element={<ExportsPage />} />
                <Route path="usage" element={<UsagePage />} />
                {/* Batch 11: plans (current plan, limits, upgrade requests). */}
                <Route path="plans" element={<PlansPage />} />
                {/* Batch 23: workspaces — shared team spaces. */}
                <Route path="workspaces" element={<WorkspacesPage />} />
                {/* Batch 22: API keys, webhooks and cloud storage moved
                    out of Settings into their own pages. */}
                <Route path="api" element={<ApiKeysPage />} />
                <Route path="webhooks" element={<WebhooksPage />} />
                <Route path="cloud-storage" element={<CloudStoragePage />} />
                <Route path="settings" element={<SettingsPage />} />
                <Route path="help" element={<HelpPage />} />
              </Route>

          {/* Admin panel — all content behind the AdminRoute guard (see AdminLayout).
              The guard checks the real Laravel session: admins pass, signed-in
              non-admins get a 403, signed-out visitors get a sign-in notice.
              2026-12-03: the admin tree is wrapped in PlatformProvider so
              admin pages can use usePlatform (CloudStoragePage needs it for
              the cloud-storage gating check); the user panel has its own
              provider inside AppShell. */}
          <Route
            path="admin"
            element={
              <PlatformProvider>
                <AdminLayout />
              </PlatformProvider>
            }
          >
            <Route index element={<AdminDashboardPage />} />
            {/* Batch 10: full admin pages (users, projects, clips, jobs,
                failed jobs, platform controls, notifications, logs,
                monitor, reports). The remaining routes stay honest
                placeholders until their backend exists. */}
            <Route path="users" element={<AdminUsersPage />} />
            <Route path="users/:id" element={<AdminUserDetailPage />} />
            <Route path="projects" element={<AdminProjectsPage />} />
            <Route path="clips" element={<AdminClipsPage />} />
            <Route path="jobs" element={<AdminJobsPage />} />
            <Route path="failed-jobs" element={<AdminFailedJobsPage />} />
            {/* Batch 11: plans (CRUD + assign) and plan requests (approve/decline). */}
            <Route path="plans" element={<AdminPlansPage />} />
            <Route path="plan-requests" element={<AdminPlanRequestsPage />} />
            <Route path="platform" element={<AdminPlatformPage />} />
            {/* 2026-12-03 (user request): Cloud Storage config (R2/S3
                keys) moved here from the user sidebar — same page
                component as /cloud-storage, now admin-only. The old
                user route stays live by direct URL. */}
            <Route path="cloud-storage" element={<CloudStoragePage />} />
            {/* These URLs have no page of their own — the features
                live as sections elsewhere, so redirect instead of
                404ing a bookmarked or documented link. */}
            <Route path="backup" element={<Navigate to="/admin/settings" replace />} />
            <Route path="activity-log" element={<Navigate to="/admin/logs" replace />} />
            <Route path="platform-controls" element={<Navigate to="/admin/platform" replace />} />
            <Route
              path="payments"
              element={<AdminGenericPage title="Payments & Billing" subtitle="Payments and invoices." billingNotEnabled />}
            />
            <Route
              path="subscriptions"
              element={<AdminGenericPage title="Subscriptions" subtitle="Active and past subscriptions." billingNotEnabled />}
            />
            <Route path="credits" element={<AdminGenericPage title="Credits Management" subtitle="Credit balances and adjustments." />} />
            <Route path="ai-settings" element={<AdminGenericPage title="AI Settings" subtitle="Moment detection and clipping model settings." />} />
            <Route path="ffmpeg" element={<AdminGenericPage title="FFmpeg Settings" subtitle="Encoding presets and FFmpeg paths." />} />
            <Route path="whisper" element={<AdminGenericPage title="Whisper Settings" subtitle="Transcription model and language settings." />} />
            <Route path="opencv" element={<AdminGenericPage title="OpenCV Settings" subtitle="Scene detection and face tracking settings." />} />
            <Route path="queue" element={<AdminGenericPage title="Queue & Worker Settings" subtitle="Queue, workers and concurrency." />} />
            <Route path="website" element={<AdminGenericPage title="Website Settings" subtitle="Site name, branding and public pages." />} />
            <Route path="notifications" element={<AdminNotificationsPage />} />
            <Route path="tickets" element={<AdminGenericPage title="Support Tickets" subtitle="User support requests." />} />
            <Route path="logs" element={<AdminLogsPage />} />
            <Route path="monitor" element={<AdminMonitorPage />} />
            <Route path="reports" element={<AdminReportsPage />} />
            <Route path="settings" element={<AdminSettingsPage />} />
          </Route>

          <Route path="*" element={<NotFoundPage />} />
            </Routes>
            {/* PWA (2026-11-29): floating install prompt on every page,
                including the auth pages — hidden once installed. */}
            <InstallPrompt />
            {/* First-visit notification permission (2026-12-06): asks
                once on first open as a signed-in user; sequenced
                after the install card so the two never stack. */}
            <NotificationPrompt />
          </PreferencesProvider>
        </AuthProvider>
      </ProjectProvider>
    </BrowserRouter>
  )
}
