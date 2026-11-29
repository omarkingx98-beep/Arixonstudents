import React, { useState, useEffect } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { LanguageProvider } from './context/LanguageContext';
import { AdminProvider, useAdmin } from './context/AdminContext';
import { ActiveExamProvider, useActiveExam } from './context/ActiveExamContext';
import { OfflineProvider, useOffline } from './context/OfflineContext';
import { WelcomeAuth } from './components/WelcomeAuth';
import { AuthActionPage } from './components/AuthActionPage';
import { InstallPage } from './components/InstallPage';
import { OnboardingModal } from './components/OnboardingModal';
import { MandatoryBranchModal } from './components/MandatoryBranchModal';
import { AnnouncementTicker } from './components/AnnouncementTicker';
import { NotificationsDrawer } from './components/NotificationsDrawer';
import { PublicProfileModal } from './components/PublicProfileModal';
import { ChatModal } from './components/ChatModal';
import { UserSearchModal } from './components/UserSearchModal';
import { Header } from './components/Header';
import { BottomNavigation } from './components/Navigation';
import { HomeDashboard } from './components/HomeDashboard';
import { ExamsView } from './components/ExamsView';
import { CommunityForumView } from './components/CommunityForumView';
import { ChallengesView } from './components/ChallengesView';
import { StudyPlanView } from './components/StudyPlanView';
import { LeaderboardView } from './components/LeaderboardView';
import { ProfileView } from './components/ProfileView';
import { SettingsModal } from './components/SettingsModal';
import { StudentTutorialModal } from './components/StudentTutorialModal';
import { AdminPanel } from './components/admin/AdminPanel';
import { Logo } from './components/Logo';
import { Loader2, AlertTriangle, RefreshCw, ShieldAlert, WifiOff, CheckCircle2, X } from 'lucide-react';
import { seedFirstExamIfMissing, getExamById } from './lib/examService';
import { markTutorialAsSeen } from './lib/firebase';
import { subscribeToNotifications } from './lib/notificationService';
import { SideMenuDrawer } from './components/SideMenuDrawer';
import { 
  subscribeToStudentBroadcasts, 
  getStudentNotifState, 
  updateStudentNotifState, 
  calculateUnreadBroadcasts 
} from './lib/broadcastService';
import { 
  subscribeToUserUnreadMessageCount, 
  markChatAsRead, 
  getChatIdForUsers 
} from './lib/chatService';
import { subscribeToPendingFriendRequests } from './lib/friendService';
import type { NavigationTab, ExamAttempt, AppNotification, BroadcastNotification } from './types';

function MainAppShell() {
  const { status, error, profile, refreshProfile, signOut } = useAuth();
  const { isAdmin, isCheckingAdmin } = useAdmin();
  const { isExamActive, guardNavigation } = useActiveExam();
  const {
    isOnline,
    pendingSubmissions,
    isSyncing,
    lastSyncNotification,
    dismissSyncNotification,
    syncNow,
  } = useOffline();
  const [currentTab, setCurrentTab] = useState<NavigationTab>('home');
  const [examsResetSignal, setExamsResetSignal] = useState<number>(0);
  const [toastNotice, setToastNotice] = useState<string | null>(null);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [settingsInitialSubView, setSettingsInitialSubView] = useState<'main' | 'security'>('main');
  const [isTutorialOpen, setIsTutorialOpen] = useState(false);
  const [isAdminModeActive, setIsAdminModeActive] = useState<boolean>(() => {
    return window.location.hash === '#admin' || window.location.search.includes('admin=true');
  });

  // Check if current URL is a Firebase Auth Action URL (/auth/action or query parameters mode & oobCode)
  const [isAuthActionView, setIsAuthActionView] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const path = window.location.pathname;
    const params = new URLSearchParams(window.location.search);
    return path.includes('/auth/action') || path.includes('/__/auth/action') || (params.has('mode') && params.has('oobCode'));
  });

  // Dedicated PWA /install view state
  const [isInstallPage, setIsInstallPage] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const path = window.location.pathname.replace(/\/$/, '');
    return path === '/install' || window.location.hash === '#install';
  });
  const [welcomeInitialMode, setWelcomeInitialMode] = useState<'signin' | 'signup' | 'forgot'>('signin');

  // Notifications state
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [unreadNotifsCount, setUnreadNotifsCount] = useState(0);
  const [broadcasts, setBroadcasts] = useState<BroadcastNotification[]>([]);
  const [lastReadBroadcastAt, setLastReadBroadcastAt] = useState<string | null>(null);

  // E6: Realtime unread messages & pending friend requests state
  const [unreadMessagesCount, setUnreadMessagesCount] = useState(0);
  const [pendingFriendRequestsCount, setPendingFriendRequestsCount] = useState(0);

  // E1: Side menu drawer state
  const [isSideMenuOpen, setIsSideMenuOpen] = useState(false);

  // Social & Chat Modals state
  const [inspectedUserId, setInspectedUserId] = useState<string | null>(null);
  const [activeChatUser, setActiveChatUser] = useState<{
    uid: string;
    displayName: string;
    username: string;
    photoURL?: string;
    branch?: string;
  } | null>(null);
  const [isUserSearchOpen, setIsUserSearchOpen] = useState(false);

  // Cross-tab exam viewing state
  const [examInitialAttempt, setExamInitialAttempt] = useState<ExamAttempt | null>(null);
  const [examInitialViewMode, setExamInitialViewMode] = useState<'list' | 'results' | 'review'>('list');

  // Realtime direct notifications listener
  useEffect(() => {
    if (status === 'authenticated' && profile?.uid) {
      const unsubscribe = subscribeToNotifications(profile.uid, (list, unread) => {
        setNotifications(list);
        setUnreadNotifsCount(unread);
      });
      return () => unsubscribe();
    }
  }, [status, profile?.uid]);

  // E6: Realtime unread chat messages listener
  useEffect(() => {
    if (status === 'authenticated' && profile?.uid) {
      const unsub = subscribeToUserUnreadMessageCount(profile.uid, (count) => {
        setUnreadMessagesCount(count);
      });
      return () => unsub();
    }
  }, [status, profile?.uid]);

  // E6: Realtime pending friend requests listener
  useEffect(() => {
    if (status === 'authenticated' && profile?.uid) {
      const unsub = subscribeToPendingFriendRequests(profile.uid, (count) => {
        setPendingFriendRequestsCount(count);
      });
      return () => unsub();
    }
  }, [status, profile?.uid]);

  // Zero unread message counter when a conversation is open with activeChatUser
  useEffect(() => {
    if (activeChatUser?.uid && profile?.uid) {
      const chatId = getChatIdForUsers(profile.uid, activeChatUser.uid);
      markChatAsRead(chatId, profile.uid).catch(() => {});
    }
  }, [activeChatUser?.uid, profile?.uid]);

  // Realtime broadcasts listener & student notifState (D2)
  useEffect(() => {
    if (status === 'authenticated' && profile?.uid) {
      getStudentNotifState(profile.uid).then((st) => {
        if (st?.lastReadAt) setLastReadBroadcastAt(st.lastReadAt);
      });

      const unsubBroadcasts = subscribeToStudentBroadcasts(profile.branch, (bList) => {
        setBroadcasts(bList);
      });

      return () => {
        unsubBroadcasts();
      };
    }
  }, [status, profile?.uid, profile?.branch]);

  // Calculate unread official broadcasts/announcements
  const unreadBroadcastsCount = broadcasts.filter((b) => {
    if (!lastReadBroadcastAt) return true;
    return new Date(b.createdAt).getTime() > new Date(lastReadBroadcastAt).getTime();
  }).length;

  // Total Red Bell Counter = unread messages + unread direct notifications + pending friend requests + unread broadcasts/announcements
  const totalUnreadCount = unreadNotifsCount + unreadMessagesCount + pendingFriendRequestsCount + unreadBroadcastsCount;

  const handleOpenNotifications = () => {
    setIsNotificationsOpen(true);
    if (profile?.uid) {
      const now = new Date().toISOString();
      setLastReadBroadcastAt(now);
      updateStudentNotifState(profile.uid).catch(() => {});
    }
  };

  const handleOpenExamFromBroadcast = async (examId: string) => {
    setIsNotificationsOpen(false);
    try {
      const targetExam = await getExamById(examId);
      if (!targetExam || targetExam.status === 'unpublished' || targetExam.status === 'archived' || !targetExam.published) {
        setToastNotice('الامتحان غير متاح حالياً.');
        return;
      }
      setCurrentTab('exams');
    } catch {
      setToastNotice('الامتحان غير متاح حالياً.');
    }
  };

  // Automatic tutorial launch for students who have not seen it yet
  useEffect(() => {
    if (status === 'authenticated' && profile) {
      let localSeen = false;
      try {
        const storageKey = `arixon_has_seen_tutorial_${profile.uid}`;
        localSeen = localStorage.getItem(storageKey) === 'true';
      } catch {
        // Storage access restricted in private mode
      }
      if (!profile.hasSeenTutorial && !localSeen) {
        setIsTutorialOpen(true);
      }
    }
  }, [status, profile?.uid, profile?.hasSeenTutorial]);

  const handleCloseTutorial = () => {
    setIsTutorialOpen(false);
    if (profile?.uid) {
      try {
        const storageKey = `arixon_has_seen_tutorial_${profile.uid}`;
        localStorage.setItem(storageKey, 'true');
      } catch {
        // Storage access restricted
      }
      markTutorialAsSeen(profile.uid).catch((err) => {
        console.warn('Tutorial sync notice:', err);
      });
    }
  };

  // URL sync for navigation (Admin and /install PWA page)
  useEffect(() => {
    const handleUrlChange = () => {
      if (window.location.hash === '#admin') {
        setIsAdminModeActive(true);
      } else {
        setIsAdminModeActive(false);
      }

      const path = window.location.pathname.replace(/\/$/, '');
      if (path === '/install' || window.location.hash === '#install') {
        setIsInstallPage(true);
      } else {
        setIsInstallPage(false);
      }
    };

    window.addEventListener('hashchange', handleUrlChange);
    window.addEventListener('popstate', handleUrlChange);
    return () => {
      window.removeEventListener('hashchange', handleUrlChange);
      window.removeEventListener('popstate', handleUrlChange);
    };
  }, []);

  // Account Isolation: If student is not an admin, ensure they never get trapped in admin mode
  useEffect(() => {
    if (status === 'authenticated' && !isCheckingAdmin && !isAdmin && isAdminModeActive) {
      setIsAdminModeActive(false);
      if (window.location.hash === '#admin') {
        window.history.replaceState(null, '', window.location.pathname);
      }
    }
  }, [status, isCheckingAdmin, isAdmin, isAdminModeActive]);

  // Seed default Tawjihi 2009 Physics Exam into Firestore once user profile is ready
  useEffect(() => {
    if (status === 'authenticated') {
      seedFirstExamIfMissing().catch(err => {
        console.warn('Initial exam seeding notice:', err);
      });
    }
  }, [status]);

  const handleViewAttemptFromProfile = (attempt: ExamAttempt) => {
    setExamInitialAttempt(attempt);
    setExamInitialViewMode('results');
    setCurrentTab('exams');
  };

  const handleOpenAdmin = () => {
    window.location.hash = '#admin';
    setIsAdminModeActive(true);
  };

  const handleExitAdmin = () => {
    if (window.location.hash === '#admin') {
      history.replaceState(null, '', window.location.pathname);
    }
    setIsAdminModeActive(false);
  };

  const handleNavigate = (tab: NavigationTab) => {
    if (tab === 'install') {
      if (typeof window !== 'undefined') {
        window.history.pushState(null, '', '/install');
      }
      setIsInstallPage(true);
      return;
    }
    if (tab === 'exams') {
      setExamsResetSignal((s) => s + 1);
    } else {
      setExamInitialAttempt(null);
      setExamInitialViewMode('list');
    }
    setCurrentTab(tab);
  };

  // Central navigation wrappers: intercept any attempt to exit active in_progress exam
  const guardedNavigate = (tab: NavigationTab) => guardNavigation(() => handleNavigate(tab));
  const guardedOpenAdmin = () => guardNavigation(handleOpenAdmin);
  const guardedOpenSettings = () => guardNavigation(() => setIsSettingsOpen(true));
  const guardedOpenSideMenu = () => guardNavigation(() => setIsSideMenuOpen(true));

  // 0. Dedicated Firebase Auth Action Page (Reset Password, Verify Email, Recover Email)
  if (isAuthActionView) {
    return (
      <AuthActionPage
        onNavigateHome={() => {
          if (typeof window !== 'undefined') {
            window.history.replaceState(null, '', '/');
          }
          setIsAuthActionView(false);
          setWelcomeInitialMode('signin');
        }}
        onOpenForgotPassword={() => {
          if (typeof window !== 'undefined') {
            window.history.replaceState(null, '', '/');
          }
          setIsAuthActionView(false);
          setWelcomeInitialMode('forgot');
        }}
      />
    );
  }

  // 0b. Dedicated PWA /install Page (Public, accessible without login)
  if (isInstallPage) {
    return (
      <InstallPage
        onBackToApp={() => {
          if (typeof window !== 'undefined') {
            window.history.replaceState(null, '', '/');
          }
          setIsInstallPage(false);
        }}
      />
    );
  }

  // 1. Initializing / Loading Auth
  if (status === 'initializing') {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-white dark:bg-[#090d16] text-slate-900 dark:text-slate-100 p-4 transition-colors">
        <div className="flex flex-col items-center gap-4">
          <Logo size="lg" showTagline />
          <div className="flex items-center gap-2 text-xs font-semibold text-blue-600 dark:text-blue-400 mt-2">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>جارٍ التحقق من جلسة المصادقة والمزامنة...</span>
          </div>
        </div>
      </div>
    );
  }

  // 2. Unauthenticated -> First visit welcome screen
  if (status === 'unauthenticated') {
    return <WelcomeAuth initialMode={welcomeInitialMode} />;
  }

  // 3. Authenticated but first time (needs onboarding)
  if (status === 'needs_profile_setup') {
    return <OnboardingModal />;
  }

  // 4. Critical Error State
  if (status === 'error') {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-white dark:bg-[#090d16] text-slate-900 dark:text-slate-100 p-4 text-center transition-colors">
        <div className="max-w-md w-full bg-white dark:bg-[#111625] p-8 rounded-3xl border border-red-200 dark:border-red-900/50 shadow-xl">
          <div className="w-12 h-12 rounded-2xl bg-red-100 dark:bg-red-950/60 text-red-600 dark:text-red-400 flex items-center justify-center mx-auto mb-4">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <h2 className="text-xl font-bold mb-2">تعذر تحميل بيانات الحساب</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-6">
            {error || 'حدث خطأ أثناء الاتصال بخدمة Firebase. يرجى إعادة المحاولة.'}
          </p>
          <div className="flex items-center justify-center gap-3">
            <button
              onClick={() => refreshProfile()}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold transition-all cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>إعادة المحاولة</span>
            </button>
            <button
              onClick={() => signOut()}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-bold transition-all cursor-pointer"
            >
              <span>تسجيل الخروج</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // 5. Admin Panel Mode (Strict Authorization Check)
  if (isAdminModeActive) {
    if (isCheckingAdmin) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-[#070a12] text-slate-900 dark:text-slate-100">
          <div className="flex items-center gap-2 text-xs font-bold text-blue-600">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>جارٍ التحقق من الصلاحيات الإدارية...</span>
          </div>
        </div>
      );
    }

    if (!isAdmin) {
      return (
        <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 dark:bg-[#070a12] p-4 text-center">
          <div className="max-w-md w-full bg-white dark:bg-[#0c101c] p-8 rounded-3xl border border-red-200 dark:border-red-900/50 shadow-xl space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-red-100 dark:bg-red-950/60 text-red-600 flex items-center justify-center mx-auto">
              <ShieldAlert className="w-6 h-6" />
            </div>
            <h2 className="text-base font-black text-slate-900 dark:text-white">
              منطقة إدارية مقيدة
            </h2>
            <p className="text-xs text-slate-500">
              عذراً، هذا القسم مخصص حصرياً للمشرفين المعتمدين والموثقين بصلاحيات Firebase Custom Claims.
            </p>
            <button
              onClick={handleExitAdmin}
              className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold"
            >
              العودة لواجهة الطالب
            </button>
          </div>
        </div>
      );
    }

    return <AdminPanel onExitAdmin={handleExitAdmin} />;
  }

  // 6. Authenticated with full student profile loaded
  return (
    <div className="min-h-screen bg-white dark:bg-[#090d16] text-slate-900 dark:text-slate-100 transition-colors duration-200 selection:bg-blue-600 selection:text-white flex flex-col">
      {/* Top Header (hidden during active exam for zero-distraction layout) */}
      {!isExamActive && (
        <Header 
          currentTab={currentTab} 
          onTabChange={guardedNavigate} 
          onOpenSettings={guardedOpenSettings}
          onOpenTutorial={() => guardNavigation(() => setIsTutorialOpen(true))}
          onOpenAdmin={guardedOpenAdmin}
          onOpenNotifications={handleOpenNotifications}
          onOpenUserSearch={() => guardNavigation(() => setIsUserSearchOpen(true))}
          onOpenSideMenu={guardedOpenSideMenu}
          unreadNotificationsCount={totalUnreadCount}
        />
      )}

      {/* E1: Side Menu Drawer */}
      {!isExamActive && (
        <SideMenuDrawer
          isOpen={isSideMenuOpen}
          onClose={() => setIsSideMenuOpen(false)}
          onNavigate={guardedNavigate}
          onOpenTutorial={() => guardNavigation(() => setIsTutorialOpen(true))}
          onOpenUserSearch={() => guardNavigation(() => setIsUserSearchOpen(true))}
          onOpenSettings={guardedOpenSettings}
          onOpenAdmin={guardedOpenAdmin}
        />
      )}

      {/* Ticker Announcements bar immediately below Header */}
      {!isExamActive && <AnnouncementTicker onNavigate={guardedNavigate} />}

      {toastNotice && (
        <div className="bg-amber-50 dark:bg-amber-950/60 border-b border-amber-200 dark:border-amber-800 px-4 py-2 text-xs font-bold text-amber-800 dark:text-amber-200 flex items-center justify-between gap-2">
          <span>{toastNotice}</span>
          <button
            type="button"
            onClick={() => setToastNotice(null)}
            className="p-1 rounded hover:bg-black/5 cursor-pointer"
            aria-label="إغلاق"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Offline Status Banner */}
      {!isOnline && (
        <div
          id="offline-status-banner"
          dir="rtl"
          className="bg-amber-500/95 dark:bg-amber-900/90 text-slate-950 dark:text-amber-50 border-b border-amber-600/30 px-4 py-2 text-xs font-bold flex items-center justify-center gap-2 flex-wrap shadow-xs"
        >
          <WifiOff className="w-4 h-4 shrink-0" />
          <span>أنت غير متصل</span>
          {pendingSubmissions.length > 0 && (
            <span className="px-2 py-0.5 rounded-lg bg-black/10 dark:bg-white/15 text-[11px]">
              لديك {pendingSubmissions.length} امتحان بانتظار المزامنة عند عودة الاتصال
            </span>
          )}
        </div>
      )}

      {/* Pending Submissions Sync Bar when Online */}
      {isOnline && pendingSubmissions.length > 0 && (
        <div
          id="offline-pending-sync-banner"
          dir="rtl"
          className="bg-blue-50 dark:bg-blue-950/60 border-b border-blue-200 dark:border-blue-800 px-4 py-2 text-xs font-bold text-blue-800 dark:text-blue-200 flex items-center justify-center gap-3 flex-wrap"
        >
          <span>
            {isSyncing
              ? `جارٍ مزامنة ${pendingSubmissions.length} نتيجة معلّقة مع الخادم...`
              : `يوجد ${pendingSubmissions.length} امتحان محلول بدون إنترنت بانتظار المزامنة`}
          </span>
          <button
            type="button"
            onClick={() => syncNow(true)}
            disabled={isSyncing}
            className="px-3 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className={`w-3 h-3 ${isSyncing ? 'animate-spin' : ''}`} />
            <span>مزامنة الآن</span>
          </button>
        </div>
      )}

      {/* Sync Completion Toast / Banner */}
      {lastSyncNotification && (
        <div
          id="offline-sync-success-banner"
          dir="rtl"
          className="bg-emerald-600 text-white px-4 py-2.5 text-xs sm:text-sm font-bold flex items-center justify-between gap-3 shadow-md"
        >
          <div className="flex items-center gap-2 mx-auto">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{lastSyncNotification.message}</span>
          </div>
          <button
            type="button"
            onClick={dismissSyncNotification}
            className="p-1 rounded-lg hover:bg-white/20 transition-colors cursor-pointer"
            aria-label="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Mandatory Academic Branch Modal for existing students missing a branch (C1) */}
      {profile && (!profile.branch || profile.branch.trim() === '') && (
        <MandatoryBranchModal />
      )}

      {/* Main Tab View Content */}
      <main className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 pt-6 pb-24 md:pb-12">
        {currentTab === 'home' && (
          <HomeDashboard 
            onNavigate={guardedNavigate} 
            onOpenTutorial={() => setIsTutorialOpen(true)}
            onOpenUserSearch={() => setIsUserSearchOpen(true)}
            onOpenSecuritySettings={() => {
              setSettingsInitialSubView('security');
              setIsSettingsOpen(true);
            }}
            notifications={notifications}
            broadcasts={broadcasts}
            onOpenNotifications={handleOpenNotifications}
          />
        )}
        {currentTab === 'exams' && (
          <ExamsView 
            initialAttempt={examInitialAttempt}
            initialViewMode={examInitialViewMode}
            resetSignal={examsResetSignal}
            onResetView={() => {
              setExamInitialAttempt(null);
              setExamInitialViewMode('list');
            }}
          />
        )}
        {currentTab === 'community' && <CommunityForumView />}
        {currentTab === 'challenges' && <ChallengesView onNavigate={guardedNavigate} />}
        {currentTab === 'study-plan' && <StudyPlanView />}
        {currentTab === 'leaderboard' && (
          <LeaderboardView onSelectUser={(uid) => setInspectedUserId(uid)} />
        )}
        {currentTab === 'profile' && (
          <ProfileView 
            onOpenSettings={() => {
              setSettingsInitialSubView('main');
              setIsSettingsOpen(true);
            }} 
            onViewAttempt={handleViewAttemptFromProfile}
            onOpenAdmin={handleOpenAdmin}
            onSelectUser={(uid) => setInspectedUserId(uid)}
            onOpenChatWithUser={(target) => setActiveChatUser(target)}
            onOpenUserSearch={() => setIsUserSearchOpen(true)}
          />
        )}
      </main>

      {/* Bottom Navigation for Mobile (hidden during active exam) */}
      {!isExamActive && (
        <BottomNavigation 
          currentTab={currentTab} 
          onTabChange={guardedNavigate} 
        />
      )}

      {/* Global Settings Modal */}
      {isSettingsOpen && (
        <SettingsModal 
          initialSubView={settingsInitialSubView}
          onClose={() => setIsSettingsOpen(false)} 
          onOpenTutorial={() => setIsTutorialOpen(true)}
          onOpenAdmin={guardedOpenAdmin}
          onSelectUser={(uid) => setInspectedUserId(uid)}
          onOpenChatWithUser={(target) => setActiveChatUser(target)}
        />
      )}

      {/* Notifications Drawer (C3 & D2) */}
      <NotificationsDrawer
        isOpen={isNotificationsOpen}
        onClose={() => setIsNotificationsOpen(false)}
        notifications={notifications}
        broadcasts={broadcasts}
        lastReadBroadcastAt={lastReadBroadcastAt}
        onOpenExam={(examId) => guardNavigation(() => handleOpenExamFromBroadcast(examId))}
        onOpenChatWithUser={(uid, details) => {
          setIsNotificationsOpen(false);
          setActiveChatUser({
            uid,
            displayName: details.displayName,
            username: details.username,
            photoURL: details.photoURL,
            branch: details.branch,
          });
        }}
      />

      {/* Public Profile Safe Modal (C4) */}
      <PublicProfileModal
        targetUserId={inspectedUserId}
        onClose={() => setInspectedUserId(null)}
        onOpenChat={(target) => {
          setInspectedUserId(null);
          setActiveChatUser(target);
        }}
      />

      {/* Real-time 1:1 Chat Modal (C5) */}
      <ChatModal
        isOpen={!!activeChatUser}
        onClose={() => setActiveChatUser(null)}
        targetUser={activeChatUser}
      />

      {/* Student Username Search Modal */}
      {isUserSearchOpen && (
        <UserSearchModal
          isOpen={isUserSearchOpen}
          onClose={() => setIsUserSearchOpen(false)}
          onOpenProfile={(uid) => {
            setIsUserSearchOpen(false);
            setInspectedUserId(uid);
          }}
          onOpenChat={(target) => {
            setIsUserSearchOpen(false);
            setActiveChatUser(target);
          }}
        />
      )}

      {/* Interactive Student Tutorial Modal */}
      <StudentTutorialModal 
        isOpen={isTutorialOpen}
        onClose={handleCloseTutorial}
        onNavigateToTab={(tab) => {
          setExamInitialAttempt(null);
          setExamInitialViewMode('list');
          setCurrentTab(tab);
        }}
      />
    </div>
  );
}

export default function App() {
  return (
    <LanguageProvider>
      <ThemeProvider>
        <AuthProvider>
          <OfflineProvider>
            <AdminProvider>
              <ActiveExamProvider>
                <MainAppShell />
              </ActiveExamProvider>
            </AdminProvider>
          </OfflineProvider>
        </AuthProvider>
      </ThemeProvider>
    </LanguageProvider>
  );
}
