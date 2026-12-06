/**
 * Batch 5 (2026-11-25): Roman Urdu UI.
 *
 * A small i18n dictionary for the app chrome — sidebar, dashboard,
 * jobs, new-job form, wizard headings, library, brand kit, captions
 * studio, settings. Two languages only: English ('en', default) and
 * Roman Urdu ('ur' — Latin script, NEVER Devanagari).
 *
 * What is NOT translated, ever: video titles, captions, clip
 * transcripts and job notes — they stay exactly as they are.
 *
 * A key missing from the Urdu map falls back to English honestly
 * (no blank labels, no fake text) — see `translate()`.
 */

export type Language = 'en' | 'ur'
export type Theme = 'dark' | 'light'

export type TranslationKey =
  | 'navDashboard'
  | 'navMyProjects'
  | 'navPlans'
  | 'navVideoLibrary'
  | 'navTemplates'
  | 'navStockLibrary'
  | 'navAiClipper'
  | 'navMyJobs'
  | 'navStudioEditor'
  | 'navCaptionsStudio'
  | 'navBrandKit'
  | 'navExportHistory'
  | 'navPostingSchedule'
  | 'navChannelWatches'
  | 'navConnectedAccounts'
  | 'navUsageCredits'
  | 'navSettings'
  | 'navHelpSupport'
  | 'searchPlaceholder'
  | 'upgradePlan'
  | 'accountSettings'
  | 'signIn'
  | 'logOut'
  | 'register'
  | 'guestUser'
  | 'themeToggleLight'
  | 'themeToggleDark'
  | 'languageToggle'
  | 'save'
  | 'cancel'
  | 'delete'
  | 'remove'
  | 'back'
  | 'loading'
  | 'ready'
  | 'processing'
  | 'queued'
  | 'failed'
  | 'cancelled'
  | 'download'
  | 'downloadAll'
  | 'createJob'
  | 'view'
  | 'copy'
  | 'copied'
  | 'retry'
  | 'search'
  | 'upload'
  | 'close'
  | 'edit'
  | 'favourite'
  | 'dashboardTitle'
  | 'dashboardSubtitle'
  | 'statJobs'
  | 'statClips'
  | 'statStorage'
  | 'statFavourites'
  | 'recentJobs'
  | 'topClips'
  | 'whatWorksBest'
  | 'noJobsYet'
  | 'createFirstJob'
  | 'mostViralClip'
  | 'jobsTitle'
  | 'jobsSubtitle'
  | 'searchJobs'
  | 'statusFilter'
  | 'allStatuses'
  | 'noJobsFound'
  | 'showingJobs'
  | 'newJobTitle'
  | 'newJobSubtitle'
  | 'sourceVideo'
  | 'uploadVideo'
  | 'videoLink'
  | 'platform'
  | 'aspectRatio'
  | 'captionStyle'
  | 'captionPosition'
  | 'clipDuration'
  | 'clipCount'
  | 'jobType'
  | 'campaignRequirements'
  | 'notes'
  | 'createJobBtn'
  | 'bulkJobs'
  | 'chooseFile'
  | 'pasteLink'
  | 'wizardStep1'
  | 'wizardStep2'
  | 'wizardStep3'
  | 'chooseSource'
  | 'chooseStyle'
  | 'processTitle'
  | 'libraryTitle'
  | 'librarySubtitle'
  | 'searchLibrary'
  | 'favouritesOnly'
  | 'noClipsYet'
  | 'brandKitTitle'
  | 'brandKitSubtitle'
  | 'introVideo'
  | 'outroVideo'
  | 'logoImage'
  | 'livePreview'
  | 'noAssetYet'
  | 'captionsTitle'
  | 'captionsSubtitle'
  | 'sampleText'
  | 'settingsTitle'
  | 'settingsSubtitle'
  | 'tabProfile'
  | 'tabSecurity'
  | 'tabNotifications'
  | 'tabPreferences'
  | 'tabStorage'
  | 'tabBilling'
  | 'tabCloudStorage'
  | 'tabStockFootage'
  | 'tabApiKeys'
  | 'tabWebhooks'
  | 'pushTitle'
  | 'pushDesc'
  | 'pushEnable'
  | 'pushDisable'
  | 'pushOn'
  | 'pushOff'
  | 'pushUnsupportedBrowser'
  | 'pushBlocked'
  | 'pushNotConfigured'
  | 'pushSoundNote'
  | 'pushWorking'
  | 'pushThisBrowser'
  | 'pushOtherBrowsers'
  | 'pushRemove'
  | 'notifPromptTitle'
  | 'notifPromptBody'
  | 'notifPromptAllow'
  | 'notifPromptDeny'
  | 'notifPromptChangeLater'
  | 'bellPushHint'
  | 'bellPushBlocked'
  | 'appearance'
  | 'themeLabel'
  | 'languageLabel'
  | 'darkTheme'
  | 'lightTheme'
  | 'english'
  | 'romanUrdu'
  | 'saveChanges'
  | 'cloudStorageDesc'
  | 'cloudProvider'
  | 'cloudEndpoint'
  | 'cloudBucket'
  | 'cloudRegion'
  | 'cloudAccessKey'
  | 'cloudSecretKey'
  | 'cloudEnabled'
  | 'testConnection'
  | 'testingConnection'
  | 'connectionOk'
  | 'connectionFailed'
  | 'secretSaved'
  | 'clipsReady'
  | 'jobDetails'
  | 'welcomeBack'
  | 'statProjects'
  | 'statProcessing'
  | 'recentProjects'
  | 'gettingStarted'
  | 'recentExports'
  | 'quickActions'
  | 'recentActivity'
  | 'viewAll'
  | 'noProjectsYet'
  | 'voiceBackground'
  | 'navApiKeys'
  | 'navWebhooks'
  | 'navCloudStorage'
  | 'navVoices'
  | 'navWorkspaces'
  | 'navAvatars'
  | 'apiKeysTitle'
  | 'apiKeysSubtitle'
  | 'webhooksTitle'
  | 'webhooksSubtitle'
  | 'cloudStorageTitle'
  | 'cloudStorageSubtitle'
  | 'voicesTitle'
  | 'voicesSubtitle'
  | 'workspacesTitle'
  | 'workspacesSubtitle'
  | 'avatarsTitle'
  | 'avatarsSubtitle'
  | 'exportAiExtras'

const EN: Record<TranslationKey, string> = {
  navDashboard: 'Dashboard',
  navMyProjects: 'My Projects',
  navPlans: 'Plans',
  navVideoLibrary: 'Video Library',
  navTemplates: 'Templates',
  navStockLibrary: 'Stock Library',
  navAiClipper: 'AI Clipper',
  navMyJobs: 'My Jobs',
  navStudioEditor: 'Studio Editor',
  navCaptionsStudio: 'Captions Studio',
  navBrandKit: 'Brand Kit',
  navExportHistory: 'Export History',
  navPostingSchedule: 'Posting Schedule',
  navChannelWatches: 'Channel Watches',
  navConnectedAccounts: 'Connected Accounts',
  navUsageCredits: 'Usage & Credits',
  navSettings: 'Settings',
  navHelpSupport: 'Help & Support',
  searchPlaceholder: 'Search projects, videos… (filters My Projects)',
  upgradePlan: 'Upgrade Plan',
  accountSettings: 'Account settings',
  signIn: 'Sign in',
  logOut: 'Log out',
  register: 'Register',
  guestUser: 'Guest User',
  themeToggleLight: 'Switch to light theme',
  themeToggleDark: 'Switch to dark theme',
  languageToggle: 'Switch language',
  save: 'Save',
  cancel: 'Cancel',
  delete: 'Delete',
  remove: 'Remove',
  back: 'Back',
  loading: 'Loading…',
  ready: 'Ready',
  processing: 'Processing',
  queued: 'Queued',
  failed: 'Failed',
  cancelled: 'Cancelled',
  download: 'Download',
  downloadAll: 'Download all',
  createJob: 'Create job',
  view: 'View',
  copy: 'Copy',
  copied: 'Copied',
  retry: 'Retry',
  search: 'Search',
  upload: 'Upload',
  close: 'Close',
  edit: 'Edit',
  favourite: 'Favourite',
  dashboardTitle: 'Dashboard',
  dashboardSubtitle: 'Your clips, jobs and what is working best.',
  statJobs: 'Total jobs',
  statClips: 'Clips ready',
  statStorage: 'Storage used',
  statFavourites: 'Favourites',
  recentJobs: 'Recent jobs',
  topClips: 'Top clips',
  whatWorksBest: 'What works best',
  noJobsYet: 'No jobs yet',
  createFirstJob: 'Create your first job',
  mostViralClip: 'Most viral clip',
  jobsTitle: 'My Projects',
  jobsSubtitle: 'Every job you created, newest first.',
  searchJobs: 'Search jobs…',
  statusFilter: 'Status',
  allStatuses: 'All statuses',
  noJobsFound: 'No jobs found.',
  showingJobs: 'Showing jobs',
  newJobTitle: 'New Job',
  newJobSubtitle: 'Upload a video or paste a link, pick your style, and the engine cuts the clips.',
  sourceVideo: 'Source video',
  uploadVideo: 'Upload a video',
  videoLink: 'Video link',
  platform: 'Platform',
  aspectRatio: 'Aspect ratio',
  captionStyle: 'Caption style',
  captionPosition: 'Caption position',
  clipDuration: 'Clip duration',
  clipCount: 'Clip count',
  jobType: 'Job type',
  campaignRequirements: 'Campaign informations',
  notes: 'Notes',
  createJobBtn: 'Create job',
  bulkJobs: 'Bulk jobs',
  chooseFile: 'Choose a file',
  pasteLink: 'Paste a link',
  wizardStep1: 'Step 1 — Choose your video',
  wizardStep2: 'Step 2 — Style your clips',
  wizardStep3: 'Step 3 — Process',
  chooseSource: 'Choose your source',
  chooseStyle: 'Choose a style',
  processTitle: 'Process your clips',
  libraryTitle: 'Video Library',
  librarySubtitle: 'Every clip the engine has made for you.',
  searchLibrary: 'Search library…',
  favouritesOnly: 'Favourites only',
  noClipsYet: 'No clips yet.',
  brandKitTitle: 'Brand Kit',
  brandKitSubtitle: 'Your intro, outro and logo — stitched onto your clips.',
  introVideo: 'Intro video',
  outroVideo: 'Outro video',
  logoImage: 'Logo',
  livePreview: 'Live preview',
  noAssetYet: 'No asset uploaded yet.',
  captionsTitle: 'Captions Studio',
  captionsSubtitle: 'Preview caption styles on a sample clip.',
  sampleText: 'Sample text',
  settingsTitle: 'Settings',
  settingsSubtitle: 'Manage your account settings.',
  tabProfile: 'Profile',
  tabSecurity: 'Security',
  tabNotifications: 'Notifications',
  tabPreferences: 'Preferences',
  tabStorage: 'Storage',
  tabBilling: 'Billing',
  tabCloudStorage: 'Cloud Storage',
  tabStockFootage: 'Stock Footage',
  tabApiKeys: 'API Keys',
  tabWebhooks: 'Webhooks',
  pushTitle: 'Clip notifications',
  pushDesc:
    'Get a phone notification for everything — clips ready or failed, re-renders, new videos found by channel watches, plan and account changes, and admin announcements. Tap a notification to open the page it is about.',
  pushEnable: 'Turn on phone notifications',
  pushDisable: 'Turn off phone notifications',
  pushOn: 'On — this phone will be notified',
  pushOff: 'Off',
  pushUnsupportedBrowser:
    'Phone notifications are not supported in this browser — use Chrome on Android, or Safari 16+ on iPhone.',
  pushBlocked:
    'Notifications are blocked in this browser. Allow them for this site in your browser settings, then turn them on here.',
  pushNotConfigured:
    'Push notifications are not set up on the server yet — the toggle will work once the server is configured.',
  pushSoundNote:
    'Sound & vibration: your phone plays its own notification sound and vibrates — a website cannot set its own sound. The banner and lock-screen display follow your phone’s notification settings; Do Not Disturb can silence them.',
  pushWorking: 'Working…',
  pushThisBrowser: 'This browser',
  pushOtherBrowsers: 'Other browsers',
  pushRemove: 'Remove',
  notifPromptTitle: 'Allow Magician Clipper to send you notifications?',
  notifPromptBody:
    'Allow notifications and we will tell you when your clips are ready, when a job fails or is cancelled, and when a watched channel posts a new video.',
  notifPromptAllow: 'Allow',
  notifPromptDeny: "Don't allow",
  notifPromptChangeLater: 'You can change this anytime in Settings → Notifications.',
  bellPushHint:
    'Turn on clip notifications in Settings → Notifications to get a phone alert when a job is ready.',
  bellPushBlocked:
    'Phone notifications are blocked in this browser — allow them in browser settings to get job alerts.',
  appearance: 'Appearance',
  themeLabel: 'Theme',
  languageLabel: 'Language',
  darkTheme: 'Dark',
  lightTheme: 'Light',
  english: 'English',
  romanUrdu: 'Roman Urdu',
  saveChanges: 'Save Changes',
  cloudStorageDesc:
    'Store new clips, thumbnails and sources in your own S3-compatible bucket (Cloudflare R2, AWS S3, or a custom endpoint) so they survive server restarts. Your keys are stored encrypted and never shown again.',
  cloudProvider: 'Provider',
  cloudEndpoint: 'Endpoint URL',
  cloudBucket: 'Bucket name',
  cloudRegion: 'Region',
  cloudAccessKey: 'Access key ID',
  cloudSecretKey: 'Secret access key',
  cloudEnabled: 'Use cloud storage for new files',
  testConnection: 'Test connection',
  testingConnection: 'Testing…',
  connectionOk: 'Connected — write, read and delete all worked.',
  connectionFailed: 'Connection failed',
  secretSaved: 'Secret saved (hidden — enter a new one to change it)',
  clipsReady: 'clips ready',
  jobDetails: 'Job details',
  welcomeBack: 'Welcome back',
  statProjects: 'Total Projects',
  statProcessing: 'Processing',
  recentProjects: 'Recent projects',
  gettingStarted: 'Getting started',
  recentExports: 'Recent exports',
  quickActions: 'Quick actions',
  recentActivity: 'Recent activity',
  viewAll: 'View All',
  noProjectsYet: 'No projects yet',
  navApiKeys: 'API Keys',
  navWebhooks: 'Webhooks',
  navCloudStorage: 'Cloud Storage',
  navVoices: 'Voices',
  navWorkspaces: 'Workspaces',
  navAvatars: 'Avatars',
  apiKeysTitle: 'API Keys',
  apiKeysSubtitle: 'Create and manage keys for the public API.',
  webhooksTitle: 'Webhooks',
  webhooksSubtitle: 'Get notified at your URL when a job finishes, fails, or a clip is ready.',
  cloudStorageTitle: 'Cloud Storage',
  cloudStorageSubtitle: 'Store new clips in your own S3-compatible bucket.',
  voicesTitle: 'Voices',
  voicesSubtitle: 'Your cloned voices and text-to-speech voices.',
  workspacesTitle: 'Workspaces',
  workspacesSubtitle: 'Shared spaces for your team — invite members and work on projects together.',
  avatarsTitle: 'Avatars',
  avatarsSubtitle: 'Your AI presenter avatars for faceless-style clips.',
  exportAiExtras: 'Export & AI extras',
  voiceBackground: 'Voice & background',
}

/** Roman Urdu (Latin script). Keys not listed here fall back to English. */
const UR: Partial<Record<TranslationKey, string>> = {
  navDashboard: 'Dashboard',
  navMyProjects: 'Mere Projects',
  navPlans: 'Plans',
  navVideoLibrary: 'Video Library',
  navTemplates: 'Templates',
  navStockLibrary: 'Stock Library',
  navAiClipper: 'AI Clipper',
  navMyJobs: 'Meri Jobs',
  navStudioEditor: 'Studio Editor',
  navCaptionsStudio: 'Captions Studio',
  navBrandKit: 'Brand Kit',
  navExportHistory: 'Export History',
  navPostingSchedule: 'Posting Schedule',
  navChannelWatches: 'Channel Watches',
  navConnectedAccounts: 'Connected Accounts',
  navUsageCredits: 'Usage aur Credits',
  navSettings: 'Settings',
  navHelpSupport: 'Madad aur Support',
  searchPlaceholder: 'Projects, videos talaash karein… (Mere Projects filter karta hai)',
  upgradePlan: 'Plan Upgrade karein',
  accountSettings: 'Account settings',
  signIn: 'Sign in karein',
  logOut: 'Log out karein',
  register: 'Register karein',
  guestUser: 'Mehman',
  themeToggleLight: 'Light theme karein',
  themeToggleDark: 'Dark theme karein',
  languageToggle: 'Zubaan badlein',
  save: 'Save karein',
  cancel: 'Mansookh karein',
  delete: 'Delete karein',
  remove: 'Hatayein',
  back: 'Wapas',
  loading: 'Load ho raha hai…',
  ready: 'Tayyar',
  processing: 'Ban rahi hai',
  queued: 'Qataar mein',
  failed: 'Nakaam',
  cancelled: 'Mansookh',
  download: 'Download karein',
  downloadAll: 'Sab download karein',
  createJob: 'Job banayein',
  view: 'Dekhein',
  copy: 'Copy karein',
  copied: 'Copy ho gaya',
  retry: 'Dobara koshish karein',
  search: 'Talaash karein',
  upload: 'Upload karein',
  close: 'Band karein',
  edit: 'Tabdeel karein',
  favourite: 'Pasandeeda',
  dashboardTitle: 'Dashboard',
  dashboardSubtitle: 'Aap ki clips, jobs aur jo behtar kaam kar raha hai.',
  statJobs: 'Kul jobs',
  statClips: 'Tayyar clips',
  statStorage: 'Storage istemal',
  statFavourites: 'Pasandeeda',
  recentJobs: 'Haal ki jobs',
  topClips: 'Behtareen clips',
  whatWorksBest: 'Kya behtar kaam karta hai',
  noJobsYet: 'Abhi koi job nahi',
  createFirstJob: 'Apni pehli job banayein',
  mostViralClip: 'Sab se viral clip',
  jobsTitle: 'Mere Projects',
  jobsSubtitle: 'Aap ki har job, nayi pehle.',
  searchJobs: 'Jobs talaash karein…',
  statusFilter: 'Status',
  allStatuses: 'Tamam statuses',
  noJobsFound: 'Koi job nahi mili.',
  showingJobs: 'Jobs dikhayi ja rahi hain',
  newJobTitle: 'Nayi Job',
  newJobSubtitle: 'Video upload karein ya link lagayein, style chunein, engine clips bana dega.',
  sourceVideo: 'Source video',
  uploadVideo: 'Video upload karein',
  videoLink: 'Video ka link',
  platform: 'Platform',
  aspectRatio: 'Video size',
  captionStyle: 'Caption style',
  captionPosition: 'Caption ki jagah',
  clipDuration: 'Clip ki muddat',
  clipCount: 'Clips ki tadaad',
  jobType: 'Job ki qism',
  campaignRequirements: 'Campaign ki maloomat',
  notes: 'Notes',
  createJobBtn: 'Job banayein',
  bulkJobs: 'Bulk jobs',
  chooseFile: 'File chunein',
  pasteLink: 'Link lagayein',
  wizardStep1: 'Step 1 — Apni video chunein',
  wizardStep2: 'Step 2 — Clips ka style chunein',
  wizardStep3: 'Step 3 — Process karein',
  chooseSource: 'Source chunein',
  chooseStyle: 'Style chunein',
  processTitle: 'Apni clips process karein',
  libraryTitle: 'Video Library',
  librarySubtitle: 'Engine ne aap ke liye har clip banayi hai.',
  searchLibrary: 'Library talaash karein…',
  favouritesOnly: 'Sirf pasandeeda',
  noClipsYet: 'Abhi koi clip nahi.',
  brandKitTitle: 'Brand Kit',
  brandKitSubtitle: 'Aap ka intro, outro aur logo — clips par lag jayein ge.',
  introVideo: 'Intro video',
  outroVideo: 'Outro video',
  logoImage: 'Logo',
  livePreview: 'Live preview',
  noAssetYet: 'Abhi koi file upload nahi hui.',
  captionsTitle: 'Captions Studio',
  captionsSubtitle: 'Namuna clip par caption styles dekhein.',
  sampleText: 'Namuna text',
  settingsTitle: 'Settings',
  settingsSubtitle: 'Apni account settings sambhalein.',
  tabProfile: 'Profile',
  tabSecurity: 'Security',
  tabNotifications: 'Notifications',
  tabPreferences: 'Preferences',
  tabStorage: 'Storage',
  tabBilling: 'Billing',
  tabCloudStorage: 'Cloud Storage',
  tabStockFootage: 'Stock Footage',
  tabApiKeys: 'API Keys',
  tabWebhooks: 'Webhooks',
  pushTitle: 'Clip notifications',
  pushDesc:
    'Har cheez ki phone par notification milegi — clips tayyar ya fail hon, re-render, channel watch par nayi video, plan ya account mein tabdeeli, aur admin announcements. Notification par tap karein to mutaliqa page khul jayega.',
  pushEnable: 'Phone notifications on karein',
  pushDisable: 'Phone notifications band karein',
  pushOn: 'On hai — is phone par notification aayegi',
  pushOff: 'Band hai',
  pushUnsupportedBrowser:
    'Is browser mein phone notifications nahi chaltin — Android par Chrome, ya iPhone par Safari 16+ istemal karein.',
  pushBlocked:
    'Is browser mein notifications block hain. Browser ki settings mein is site ke liye allow karein, phir yahan on karein.',
  pushNotConfigured:
    'Server par push notifications abhi set up nahi hain — server configure hote hi toggle kaam karega.',
  pushSoundNote:
    'Sound aur vibration: phone apni notification sound bajayega aur vibrate karega — website apni sound nahi laga sakti. Banner aur lock screen aapki phone settings ke mutabiq dikhengi; Do Not Disturb inhein khamosh kar sakta hai.',
  pushWorking: 'Ho raha hai…',
  pushThisBrowser: 'Is browser',
  pushOtherBrowsers: 'Doosre browsers',
  pushRemove: 'Hata dein',
  notifPromptTitle: 'Kya Magician Clipper aap ko notifications bhej sakta hai?',
  notifPromptBody:
    'Notifications on karein — jab aap ke clips tayyar hon, job fail ya cancel ho, ya watched channel par nayi video aaye, to aap ko phone par notification milegi.',
  notifPromptAllow: 'Allow karein',
  notifPromptDeny: 'Allow na karein',
  notifPromptChangeLater: 'Aap ye kabhi bhi Settings → Notifications mein badal sakte hain.',
  bellPushHint:
    'Job tayyar hote hi phone par alert ke liye Settings → Notifications mein clip notifications on karein.',
  bellPushBlocked:
    'Is browser mein phone notifications block hain — job alerts ke liye browser settings mein allow karein.',
  appearance: 'Shakal',
  themeLabel: 'Theme',
  languageLabel: 'Zubaan',
  darkTheme: 'Dark',
  lightTheme: 'Light',
  english: 'English',
  romanUrdu: 'Roman Urdu',
  saveChanges: 'Tabdeeliyan save karein',
  cloudStorageDesc:
    'Nayi clips, thumbnails aur sources apne S3-compatible bucket (Cloudflare R2, AWS S3, ya custom endpoint) mein rakhein taake server restart par bhi mehfooz rahein. Aap ki keys encrypted save hoti hain aur dobara kabhi dikhayi nahi deti.',
  cloudProvider: 'Provider',
  cloudEndpoint: 'Endpoint URL',
  cloudBucket: 'Bucket ka naam',
  cloudRegion: 'Region',
  cloudAccessKey: 'Access key ID',
  cloudSecretKey: 'Secret access key',
  cloudEnabled: 'Nayi files ke liye cloud storage istemal karein',
  testConnection: 'Connection test karein',
  testingConnection: 'Test ho raha hai…',
  connectionOk: 'Connect ho gaya — write, read aur delete sab kaam kar gaye.',
  connectionFailed: 'Connection nakaam',
  secretSaved: 'Secret save hai (chhupa hua — badalne ke liye naya likhein)',
  clipsReady: 'clips tayyar hain',
  jobDetails: 'Job ki tafseel',
  welcomeBack: 'Wapas khush aamdeed',
  statProjects: 'Kul Projects',
  statProcessing: 'Ban rahi hai',
  recentProjects: 'Haal ke projects',
  gettingStarted: 'Shuru karein',
  recentExports: 'Haal ke exports',
  quickActions: 'Jaldi actions',
  recentActivity: 'Haal ki activity',
  viewAll: 'Sab dekhein',
  noProjectsYet: 'Abhi koi project nahi',
  navApiKeys: 'API Keys',
  navWebhooks: 'Webhooks',
  navCloudStorage: 'Cloud Storage',
  navVoices: 'Voices',
  navWorkspaces: 'Workspaces',
  navAvatars: 'Avatars',
  apiKeysTitle: 'API Keys',
  apiKeysSubtitle: 'Public API ke liye keys banayein aur sambhalein.',
  webhooksTitle: 'Webhooks',
  webhooksSubtitle: 'Job mukammal ya nakaam ho ya clip tayyar ho to apne URL par khabar payein.',
  cloudStorageTitle: 'Cloud Storage',
  cloudStorageSubtitle: 'Nayi clips apne S3-compatible bucket mein rakhein.',
  voicesTitle: 'Voices',
  voicesSubtitle: 'Aap ki cloned voices aur text-to-speech voices.',
  workspacesTitle: 'Workspaces',
  workspacesSubtitle: 'Apni team ke liye shared jagah — members ko invite karein aur projects par saath kaam karein.',
  avatarsTitle: 'Avatars',
  avatarsSubtitle: 'Aap ke AI presenter avatars — faceless clips ke liye.',
  exportAiExtras: 'Export aur AI extras',
  voiceBackground: 'Voice aur background',
}

/**
 * Translate a key. Unknown language or a key missing from the Urdu
 * map falls back to English — a missing translation is never a blank
 * label. Video titles, captions, transcripts and job notes are never
 * passed through here.
 */
export function translate(key: TranslationKey, language: Language): string {
  if (language === 'ur') {
    return UR[key] ?? EN[key]
  }
  return EN[key]
}

export const LANGUAGES: { id: Language; label: string }[] = [
  { id: 'en', label: 'English' },
  { id: 'ur', label: 'Roman Urdu' },
]

export const THEMES: { id: Theme; labelKey: TranslationKey }[] = [
  { id: 'dark', labelKey: 'darkTheme' },
  { id: 'light', labelKey: 'lightTheme' },
]
