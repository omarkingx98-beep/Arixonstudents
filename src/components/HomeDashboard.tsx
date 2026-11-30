import React, { useEffect, useMemo, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import {
  Trophy,
  Award,
  BookOpen,
  Percent,
  ArrowLeft,
  Bell,
  Calendar,
  Flame,
  Compass,
  Clock,
  Play,
  KeyRound,
  X,
  Swords,
  MessageSquare,
  Target,
  MapPin,
  CheckCircle2,
  Star,
} from 'lucide-react';
import { PromoCarousel } from './PromoCarousel';
import {
  getExamsList,
  fetchLeaderboardWithFilters,
  getUserExamHistory,
  type ServerLeaderboardResponse,
} from '../lib/examService';
import {
  getMistakeQuestionsAndAnalytics,
  TAWJIHI_2009_EXAM_DATES,
  type SubjectWeaknessSummary,
} from '../lib/studyPlanService';
import { getBranchSubjects } from '../data/curriculumSubjects';
import type {
  Exam,
  ExamAttempt,
  NavigationTab,
  AppNotification,
  BroadcastNotification,
} from '../types';

interface HomeDashboardProps {
  onNavigate: (tab: NavigationTab) => void;
  onOpenTutorial?: () => void;
  onOpenUserSearch?: () => void;
  onOpenSecuritySettings?: () => void;
  notifications?: AppNotification[];
  broadcasts?: BroadcastNotification[];
  onOpenNotifications?: () => void;
}

const WEEKLY_GOAL_STORAGE_KEY = 'arixon_weekly_goal_pts';

function isLegacyOct20String(value?: string): boolean {
  const s = String(value || '');
  return s.includes('20 أكتوبر') || s.includes('إيقاف امتحان العربية الوزاري');
}

function computeStreakDaysFromHistory(
  storedStreak: number,
  history: ExamAttempt[],
  lastActiveAt?: string
): number {
  if (storedStreak > 0) return storedStreak;

  const dayKeys = new Set<string>();
  for (const att of history) {
    const raw = att.submittedAt || att.lastSavedAt || att.startedAt;
    if (!raw) continue;
    const d = new Date(raw);
    if (!Number.isNaN(d.getTime())) {
      dayKeys.add(d.toISOString().slice(0, 10));
    }
  }
  if (lastActiveAt) {
    const d = new Date(lastActiveAt);
    if (!Number.isNaN(d.getTime())) {
      dayKeys.add(d.toISOString().slice(0, 10));
    }
  }
  if (dayKeys.size === 0) return 0;

  const sortedDays = Array.from(dayKeys).sort((a, b) => (a > b ? -1 : 1));
  const todayStr = new Date().toISOString().slice(0, 10);
  const yesterdayStr = new Date(Date.now() - 86400000).toISOString().slice(0, 10);

  if (sortedDays[0] !== todayStr && sortedDays[0] !== yesterdayStr) {
    // Active previously, show at least 1 if history has activity
    return history.length > 0 ? 1 : 0;
  }

  let count = 1;
  let cursorMs = new Date(`${sortedDays[0]}T00:00:00Z`).getTime();
  for (let i = 1; i < sortedDays.length; i++) {
    const expectedPrev = new Date(cursorMs - 86400000).toISOString().slice(0, 10);
    if (sortedDays[i] === expectedPrev) {
      count += 1;
      cursorMs -= 86400000;
    } else {
      break;
    }
  }
  return count;
}

export const HomeDashboard: React.FC<HomeDashboardProps> = ({
  onNavigate,
  onOpenSecuritySettings,
  notifications = [],
  broadcasts = [],
  onOpenNotifications,
}) => {
  const { user, profile, hasPasswordProvider } = useAuth();
  const { language, t } = useLanguage();
  const [isDismissedPasswordBanner, setIsDismissedPasswordBanner] = useState(false);

  // Live Clock
  const [now, setNow] = useState<Date>(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(timer);
  }, []);

  // Weekly Goal Target (persisted locally)
  const [weeklyTarget, setWeeklyTarget] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(WEEKLY_GOAL_STORAGE_KEY));
      if (saved && saved >= 50 && saved <= 2000) return saved;
    } catch {}
    return 200;
  });
  const [isEditingGoal, setIsEditingGoal] = useState(false);

  // Live Data for Rich Dashboard
  const [exams, setExams] = useState<Exam[]>([]);
  const [examHistory, setExamHistory] = useState<ExamAttempt[]>([]);
  const [weeklyBoard, setWeeklyBoard] = useState<ServerLeaderboardResponse | null>(null);
  const [allBoard, setAllBoard] = useState<ServerLeaderboardResponse | null>(null);
  const [weaknesses, setWeaknesses] = useState<SubjectWeaknessSummary[]>([]);
  const [mistakesCount, setMistakesCount] = useState(0);

  const userBranch =
    profile?.branch === 'أدبي' ? 'أدبي' : profile?.branch === 'علمي' ? 'علمي' : 'all';

  useEffect(() => {
    if (!profile?.uid) return;
    let mounted = true;
    const loadDashboard = () => {
      Promise.all([
        getExamsList('all', profile.uid, userBranch).catch(() => [] as Exam[]),
        fetchLeaderboardWithFilters('weekly', userBranch).catch(() => null),
        fetchLeaderboardWithFilters('all', userBranch).catch(() => null),
        getUserExamHistory(profile.uid).catch(() => [] as ExamAttempt[]),
        getMistakeQuestionsAndAnalytics(profile.uid).catch(() => ({ mistakes: [], subjectAnalytics: [] })),
      ]).then(([exList, wb, ab, hist, mRes]) => {
        if (!mounted) return;
        setExams(exList);
        setWeeklyBoard(wb);
        setAllBoard(ab);
        setExamHistory(hist);
        setWeaknesses(mRes.subjectAnalytics);
        setMistakesCount(mRes.mistakes.length);
      });
    };
    loadDashboard();
    const handleSync = () => loadDashboard();
    window.addEventListener('arixon:offline-sync-complete', handleSync);
    return () => {
      mounted = false;
      window.removeEventListener('arixon:offline-sync-complete', handleSync);
    };
  }, [profile?.uid, userBranch]);

  // Real statistics strictly calculated from stored Firestore user data
  const totalPoints = profile?.totalPoints ?? 0;
  const weeklyPoints = profile?.weeklyPoints ?? 0;
  const examsCompleted = Math.max(profile?.examsCompleted ?? 0, examHistory.filter((h) => h.status === 'submitted' || h.status === 'submitted_pending').length);
  const correctAnswers = profile?.correctAnswers ?? 0;
  const wrongAnswers = profile?.wrongAnswers ?? 0;
  const streakDays = useMemo(
    () => computeStreakDaysFromHistory(profile?.streakDays ?? 0, examHistory, profile?.lastActiveAt),
    [profile?.streakDays, examHistory, profile?.lastActiveAt]
  );
  const totalQuestionsAnswered = correctAnswers + wrongAnswers;

  const accuracyFormatted =
    totalQuestionsAnswered > 0
      ? `${Math.round((correctAnswers / totalQuestionsAnswered) * 100)}%`
      : '0%';

  const myWeeklyRankEntry = useMemo(() => {
    if (!weeklyBoard?.entries || !profile?.uid) return null;
    return weeklyBoard.entries.find((e) => e.uid === profile.uid) || null;
  }, [weeklyBoard, profile?.uid]);

  const myAllRankEntry = useMemo(() => {
    if (!allBoard?.entries || !profile?.uid) return null;
    return allBoard.entries.find((e) => e.uid === profile.uid) || null;
  }, [allBoard, profile?.uid]);

  const myRankEntry = myWeeklyRankEntry || myAllRankEntry;

  const activeBoardEntries = useMemo(() => {
    if (weeklyBoard?.entries && weeklyBoard.entries.length > 0 && myWeeklyRankEntry) {
      return weeklyBoard.entries;
    }
    if (allBoard?.entries && allBoard.entries.length > 0) {
      return allBoard.entries;
    }
    return weeklyBoard?.entries || [];
  }, [weeklyBoard, allBoard, myWeeklyRankEntry]);

  const nearbyCompetitors = useMemo(() => {
    const entries = activeBoardEntries;
    if (!entries.length) return [];
    if (!profile?.uid) return entries.slice(0, 3);
    const idx = entries.findIndex((e) => e.uid === profile.uid);
    if (idx === -1) return entries.slice(0, 3);
    const start = Math.max(0, idx - 1);
    return entries.slice(start, start + 3);
  }, [activeBoardEntries, profile?.uid]);

  const completedExamIds = useMemo(() => {
    const set = new Set<string>(
      Array.isArray((profile as any)?.completedExamIds) ? (profile as any).completedExamIds : []
    );
    for (const h of examHistory) {
      if (h.examId && (h.status === 'submitted' || h.status === 'submitted_pending')) {
        set.add(h.examId);
      }
    }
    for (const ex of exams) {
      if (ex.userAttemptStatus === 'completed' || ex.userAttemptStatus === 'submitted_pending') {
        set.add(ex.id);
      }
    }
    return set;
  }, [profile, examHistory, exams]);

  const nextExam = useMemo(() => {
    return (
      exams.find((e) => e.userAttemptStatus === 'in_progress' && !completedExamIds.has(e.id)) ||
      exams.find((e) => e.userAttemptStatus === 'not_started' && !completedExamIds.has(e.id)) ||
      null
    );
  }, [exams, completedExamIds]);

  // Quick uncompleted exams ONLY (never allow retaking completed exams!)
  const quickUncompletedExams = useMemo(() => {
    return exams
      .filter(
        (ex) =>
          ex.userAttemptStatus !== 'completed' &&
          ex.userAttemptStatus !== 'submitted_pending' &&
          !completedExamIds.has(ex.id)
      )
      .slice(0, 3);
  }, [exams, completedExamIds]);

  // Favorite / branch subjects summary
  const favoriteSubjects = useMemo(() => {
    const subjectItems = getBranchSubjects(userBranch).filter((s) => s.id !== 'all');

    return subjectItems.slice(0, 4).map((subj) => {
      const matchingExams = exams.filter((e) => e.subject === subj.id);
      const completedCount = matchingExams.filter(
        (e) =>
          e.userAttemptStatus === 'completed' ||
          e.userAttemptStatus === 'submitted_pending' ||
          completedExamIds.has(e.id)
      ).length;
      const w = weaknesses.find(
        (item) =>
          item.subjectName === subj.id ||
          item.subjectName === subj.label ||
          subj.label.includes(item.subjectName) ||
          item.subjectName.includes(subj.label)
      );
      return {
        id: subj.id,
        label: subj.label,
        totalExams: matchingExams.length,
        completedCount,
        accuracy: w ? w.accuracy : null,
      };
    });
  }, [userBranch, exams, weaknesses, completedExamIds]);

  // Latest notifications + broadcasts snippet (excluding legacy Oct 20 notices)
  const recentAlerts = useMemo(() => {
    const merged: Array<{ id: string; title: string; message: string; createdAt: string; kind: 'broadcast' | 'direct'; unread?: boolean }> = [];
    for (const b of broadcasts) {
      if (isLegacyOct20String(b.title) || isLegacyOct20String(b.message)) continue;
      merged.push({
        id: `b_${b.id}`,
        title: b.title,
        message: b.message,
        createdAt: b.createdAt,
        kind: 'broadcast',
      });
    }
    for (const n of notifications) {
      if (isLegacyOct20String(n.title) || isLegacyOct20String(n.message)) continue;
      merged.push({
        id: `n_${n.id}`,
        title: n.title,
        message: n.message,
        createdAt: n.createdAt,
        kind: 'direct',
        unread: !n.read,
      });
    }
    return merged
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, 3);
  }, [broadcasts, notifications]);

  const nextScheduleExam = useMemo(() => {
    const filtered = TAWJIHI_2009_EXAM_DATES.filter(
      (d) => d.branch === 'مشترك' || userBranch === 'all' || d.branch === userBranch
    );
    return filtered[0] || null;
  }, [userBranch]);

  const weeklyProgressPct = Math.min(100, Math.round((weeklyPoints / Math.max(1, weeklyTarget)) * 100));

  const timeFormatted = useMemo(() => {
    try {
      return now.toLocaleTimeString(language === 'en' ? 'en-US' : 'ar-EG', {
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return now.toLocaleTimeString();
    }
  }, [now, language]);

  const dateFormatted = useMemo(() => {
    try {
      return now.toLocaleDateString(language === 'en' ? 'en-US' : 'ar-EG', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
      });
    } catch {
      return now.toLocaleDateString();
    }
  }, [now, language]);

  const handleSaveWeeklyGoal = (val: number) => {
    setWeeklyTarget(val);
    setIsEditingGoal(false);
    try {
      localStorage.setItem(WEEKLY_GOAL_STORAGE_KEY, String(val));
    } catch {}
  };

  return (
    <div className="space-y-6 pb-20 md:pb-8">
      {/* Top Greeting & Live Clock Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
            {language === 'en'
              ? `Welcome, ${profile?.displayName || profile?.username}`
              : `مرحبًا، ${profile?.displayName || profile?.username}`}
          </h1>
          <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
            <span>{dateFormatted}</span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1 font-semibold tabular-nums text-slate-700 dark:text-slate-200">
              <Clock className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>{timeFormatted}</span>
            </span>
            <span aria-hidden="true">·</span>
            <span>{profile?.branch || 'توجيهي 2009'}</span>
          </div>
        </div>

        {/* Streak + Governorate Rank Quick Summary */}
        <div className="flex items-center gap-2 self-start sm:self-auto">
          {profile?.city && (
            <span className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
              <MapPin className="w-3.5 h-3.5 text-blue-500" />
              <span>{profile.city}</span>
            </span>
          )}
          <span
            id="home-streak-badge"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-900/60 tabular-nums"
          >
            <Flame className="w-3.5 h-3.5" />
            <span>{streakDays} يوم</span>
          </span>
        </div>
      </div>

      {/* Google User Without Password Reminder Banner */}
      {!hasPasswordProvider && !isDismissedPasswordBanner && user?.email && (
        <div
          id="google-password-reminder-banner"
          className="p-3.5 rounded-2xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-300/70 dark:border-amber-800/60 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-amber-500 text-white shrink-0">
              <KeyRound className="w-4 h-4" />
            </div>
            <div>
              <h4 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                هل ترغب بتسجيل الدخول ببريدك الإلكتروني مباشرة؟
              </h4>
              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                حسابك مسجل عبر Google. عيّن كلمة سر الآن للدخول بأي طريقة تفضلها.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {onOpenSecuritySettings && (
              <button
                type="button"
                onClick={onOpenSecuritySettings}
                className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold transition-all cursor-pointer"
              >
                تعيين كلمة سر
              </button>
            )}
            <button
              type="button"
              onClick={() => setIsDismissedPasswordBanner(true)}
              aria-label="إغلاق التنبيه"
              className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Promotional Banners Carousel */}
      <PromoCarousel onNavigate={onNavigate} />

      {/* 4 Primary KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div
          id="stat-points-card"
          className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111625]"
        >
          <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 mb-1.5">
            <span className="text-xs font-semibold">{t('stats.points', 'النقاط')}</span>
            <Award className="w-4 h-4 text-blue-600 dark:text-blue-400" />
          </div>
          <div className="text-2xl font-black text-slate-900 dark:text-white tabular-nums">
            {totalPoints.toLocaleString()}
          </div>
          <div className="text-[11px] text-slate-400 mt-1 tabular-nums">
            أسبوعياً: {weeklyPoints.toLocaleString()} نقطة
          </div>
        </div>

        <div
          id="stat-rank-card"
          onClick={() => onNavigate('leaderboard')}
          className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111625] hover:border-blue-400/60 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 mb-1.5">
            <span className="text-xs font-semibold">{t('stats.rank', 'الترتيب')}</span>
            <Trophy className="w-4 h-4 text-amber-600 dark:text-amber-400" />
          </div>
          <div className="text-2xl font-black text-slate-900 dark:text-white tabular-nums">
            {myRankEntry ? `#${myRankEntry.rank}` : '—'}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            {myWeeklyRankEntry
              ? 'ترتيبك هذا الأسبوع'
              : myAllRankEntry
              ? 'ترتيبك في الصدارة العامة'
              : totalPoints === 0
              ? 'يتطلب إكمال اختبار'
              : 'اضغط لعرض الترتيب'}
          </div>
        </div>

        <div
          id="stat-exams-card"
          onClick={() => onNavigate('exams')}
          className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111625] hover:border-blue-400/60 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 mb-1.5">
            <span className="text-xs font-semibold">{t('stats.exams_completed', 'الاختبارات')}</span>
            <BookOpen className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
          </div>
          <div className="text-2xl font-black text-slate-900 dark:text-white tabular-nums">
            {examsCompleted}
          </div>
          <div className="text-[11px] text-slate-400 mt-1 tabular-nums">
            {exams.length > 0 ? `من أصل ${exams.length} متاح` : 'امتحان تم تسليمه'}
          </div>
        </div>

        <div
          id="stat-accuracy-card"
          onClick={() => onNavigate('study-plan')}
          className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111625] hover:border-blue-400/60 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 mb-1.5">
            <span className="text-xs font-semibold">{t('stats.accuracy', 'نسبة الدقة')}</span>
            <Percent className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div className="text-2xl font-black text-slate-900 dark:text-white tabular-nums">
            {accuracyFormatted}
          </div>
          <div className="text-[11px] text-slate-400 mt-1 tabular-nums">
            {mistakesCount > 0 ? `${mistakesCount} سؤال ببنك الأخطاء` : `${correctAnswers} إجابة صحيحة`}
          </div>
        </div>
      </div>

      {/* Dynamic Hero Action Card (Adapts cleanly for returning vs first-time student) */}
      <div
        id="home-hero-banner"
        className="relative overflow-hidden rounded-3xl border border-blue-200/70 dark:border-blue-900/50 bg-gradient-to-br from-blue-600 via-indigo-600 to-blue-700 text-white p-6 sm:p-8 shadow-lg shadow-blue-500/10"
      >
        <div className="relative z-10 max-w-2xl space-y-3">
          <div className="text-xs font-semibold text-blue-100">
            {nextExam
              ? `${nextExam.subjectNameAr} · ${nextExam.questionCount} سؤال · ${nextExam.durationMinutes} دقيقة`
              : 'منظومة امتحانات توجيهي 2009'}
          </div>

          <h2 className="text-xl sm:text-2xl md:text-3xl font-extrabold leading-tight">
            {examsCompleted > 0
              ? nextExam && nextExam.userAttemptStatus === 'in_progress'
                ? `تابع امتحانك المفتوح: ${nextExam.title}`
                : nextExam && nextExam.userAttemptStatus === 'not_started'
                ? `التحدي القادم: ${nextExam.title}`
                : `أحسنت! أكملت ${examsCompleted} امتحانات بدقة ${accuracyFormatted}`
              : 'مستعد تتحدى نفسك في أول امتحان؟'}
          </h2>

          <p className="text-sm text-blue-100 leading-relaxed max-w-xl">
            {examsCompleted > 0
              ? 'حافظ على تقدمك في لوحة الصدارة، راجع أخطاءك عبر البطاقات الذكية، أو نافس أصدقاءك في التحديات.'
              : 'منظومة امتحانات Arixon التنافسية تتيح لك اختبار مستواك الحقيقي في منهاج التوجيهي (2009) بأسئلة دقيقة وتصحيح فوري.'}
          </p>

          <div className="pt-2">
            <button
              id="home-start-exam-btn"
              type="button"
              onClick={() => onNavigate('exams')}
              className="inline-flex items-center gap-2 px-6 py-3 rounded-2xl bg-white text-blue-700 hover:bg-blue-50 font-bold text-sm shadow-md transition-all active:scale-95 cursor-pointer"
            >
              <Play className="w-4 h-4 fill-current" />
              <span>
                {nextExam?.userAttemptStatus === 'in_progress'
                  ? t('action.resume_exam', 'استئناف الامتحان')
                  : examsCompleted > 0
                  ? 'الذهاب إلى الامتحانات'
                  : t('action.start_exam', 'ابدأ الامتحان الآن')}
              </span>
              <ArrowLeft className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Middle Analytical Row: Weekly Goal + Nearby Competitors */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Weekly Goal & Tawjihi Schedule Preview */}
        <div className="p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111625] space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-bold text-sm text-slate-900 dark:text-white">
              <Target className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <span>هدفك الأسبوعي للنقاط</span>
            </div>
            <button
              type="button"
              onClick={() => setIsEditingGoal((v) => !v)}
              className="text-xs font-bold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
            >
              {isEditingGoal ? 'إغلاق' : 'تعديل الهدف'}
            </button>
          </div>

          {isEditingGoal && (
            <div className="flex items-center gap-1.5">
              {[100, 200, 350, 500].map((targetVal) => (
                <button
                  key={targetVal}
                  type="button"
                  onClick={() => handleSaveWeeklyGoal(targetVal)}
                  className={`flex-1 py-1.5 rounded-lg text-xs font-bold border cursor-pointer tabular-nums ${
                    weeklyTarget === targetVal
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {targetVal}
                </button>
              ))}
            </div>
          )}

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs tabular-nums">
              <span className="font-semibold text-slate-700 dark:text-slate-200">
                {weeklyPoints} / {weeklyTarget} نقطة هذا الأسبوع
              </span>
              <span className="font-bold text-blue-600 dark:text-blue-400">{weeklyProgressPct}%</span>
            </div>
            <div className="w-full h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full rounded-full bg-blue-600 transition-all"
                style={{ width: `${weeklyProgressPct}%` }}
              />
            </div>
          </div>

          {/* Weakness Insight + Schedule Strip */}
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <button
              type="button"
              onClick={() => onNavigate('study-plan')}
              className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800 text-right hover:border-blue-400 transition-colors cursor-pointer"
            >
              <div className="text-[11px] text-slate-500 dark:text-slate-400">أولوية المراجعة</div>
              <div className="font-bold text-slate-900 dark:text-white mt-0.5 truncate">
                {weaknesses[0]
                  ? `${weaknesses[0].subjectName} (${weaknesses[0].accuracy}%)`
                  : 'بنك الأخطاء والخطة الذكية'}
              </div>
            </button>

            {nextScheduleExam && (
              <button
                type="button"
                onClick={() => onNavigate('study-plan')}
                className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800 text-right hover:border-blue-400 transition-colors cursor-pointer"
              >
                <div className="text-[11px] text-slate-500 dark:text-slate-400">موعد وزاري قادم</div>
                <div className="font-bold text-slate-900 dark:text-white mt-0.5 tabular-nums">
                  {nextScheduleExam.subjectAr} ·{' '}
                  {Math.max(0, Math.ceil((new Date(nextScheduleExam.dateIso).getTime() - Date.now()) / 86400000))}{' '}
                  يوم
                </div>
              </button>
            )}
          </div>
        </div>

        {/* Section 1: منافسون قريبون */}
        <div
          id="home-nearby-competitors"
          className="p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111625] space-y-3.5"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-bold text-sm text-slate-900 dark:text-white">
              <Trophy className="w-4 h-4 text-amber-500" />
              <span>منافسون قريبون ({userBranch === 'all' ? 'الكل' : userBranch})</span>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('leaderboard')}
              className="text-xs font-bold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
            >
              الترتيب الكامل
            </button>
          </div>

          {nearbyCompetitors.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400">
              {examsCompleted > 0 || totalPoints > 0
                ? 'تعذر تحديث قائمة المنافسين حالياً — افتح الترتيب الكامل للمحاولة.'
                : 'ابدأ بحل أول امتحان لتظهر نتائج المنافسة وترتيبك هنا.'}
            </div>
          ) : (
            <div className="space-y-2">
              {nearbyCompetitors.map((entry) => {
                const isMe = entry.uid === profile?.uid;
                const diffFromMe = myRankEntry ? entry.points - myRankEntry.points : 0;
                return (
                  <div
                    key={entry.uid}
                    className={`px-3.5 py-2.5 rounded-xl border flex items-center justify-between gap-3 text-xs ${
                      isMe
                        ? 'bg-blue-50/70 dark:bg-blue-950/30 border-blue-300 dark:border-blue-800'
                        : 'bg-slate-50/70 dark:bg-slate-800/40 border-slate-200/70 dark:border-slate-800'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="w-6 h-6 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex items-center justify-center font-bold text-[11px] tabular-nums shrink-0">
                        #{entry.rank}
                      </span>
                      <div className="min-w-0">
                        <span className="font-bold text-slate-900 dark:text-white truncate block">
                          {entry.displayName} {isMe ? '(أنت)' : ''}
                        </span>
                        {!isMe && myRankEntry && diffFromMe !== 0 && (
                          <span className="text-[10px] text-slate-400 tabular-nums">
                            {diffFromMe > 0 ? `يسبقك بـ ${diffFromMe} نقطة` : `تسبقه بـ ${Math.abs(diffFromMe)} نقطة`}
                          </span>
                        )}
                      </div>
                    </div>
                    <span className="font-bold text-blue-600 dark:text-blue-400 tabular-nums shrink-0">
                      {entry.points.toLocaleString()} نقطة
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
            <button
              type="button"
              onClick={() => onNavigate('community')}
              className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300 hover:text-blue-600 font-semibold cursor-pointer"
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span>اسأل في المنتدى</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('challenges')}
              className="inline-flex items-center gap-1.5 text-blue-600 dark:text-blue-400 font-bold hover:underline cursor-pointer"
            >
              <Swords className="w-3.5 h-3.5" />
              <span>دوري المحافظات والتحديات</span>
            </button>
          </div>
        </div>
      </div>

      {/* Sections 2, 3, 4: مواد مفضلة + امتحانات سريعة + قسم الإشعارات */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Section 2: مواد مفضلة */}
        <div
          id="home-favorite-subjects"
          className="p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111625] space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-bold text-sm text-slate-900 dark:text-white">
              <Star className="w-4 h-4 text-amber-500" />
              <span>مواد مفضلة</span>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('exams')}
              className="text-xs font-bold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
            >
              كل المواد
            </button>
          </div>

          <div className="space-y-2">
            {favoriteSubjects.map((subj) => (
              <button
                key={subj.id}
                type="button"
                onClick={() => onNavigate('exams')}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50/80 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800 hover:border-blue-400 flex items-center justify-between gap-2 text-right transition-colors cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                    {subj.label}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {subj.totalExams > 0
                      ? `منجز ${subj.completedCount} من ${subj.totalExams}`
                      : 'امتحانات قادمة'}
                  </div>
                </div>
                {subj.accuracy !== null ? (
                  <span className="px-2 py-0.5 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-300 text-[11px] font-bold tabular-nums shrink-0">
                    {subj.accuracy}%
                  </span>
                ) : (
                  <ArrowLeft className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                )}
              </button>
            ))}
          </div>
        </div>

        {/* Section 3: امتحانات سريعة (Uncompleted only — No Retakes) */}
        <div
          id="home-quick-exams"
          className="p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111625] space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-bold text-sm text-slate-900 dark:text-white">
              <Play className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <span>امتحانات سريعة</span>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('exams')}
              className="text-xs font-bold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
            >
              الكل
            </button>
          </div>

          {quickUncompletedExams.length === 0 ? (
            <div className="py-6 text-center space-y-2">
              <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto" />
              <p className="text-xs font-bold text-slate-700 dark:text-slate-200">
                أنجزت جميع الامتحانات المتاحة حالياً!
              </p>
              <button
                type="button"
                onClick={() => onNavigate('exams')}
                className="text-xs font-bold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
              >
                استعراض السجل والنتائج
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              {quickUncompletedExams.map((ex) => (
                <button
                  key={ex.id}
                  type="button"
                  onClick={() => onNavigate('exams')}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50/80 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800 hover:border-blue-400 flex items-center justify-between gap-2 text-right transition-colors cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                      {ex.title}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      {ex.subjectNameAr} · {ex.questionCount} سؤال · {ex.durationMinutes} د
                    </div>
                  </div>
                  <span className="px-2.5 py-1 rounded-lg bg-blue-600 text-white text-[11px] font-bold shrink-0">
                    {ex.userAttemptStatus === 'in_progress' ? 'استكمال' : 'ابدأ'}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Section 4: قسم الإشعارات */}
        <div
          id="home-notifications-section"
          className="p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111625] space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-bold text-sm text-slate-900 dark:text-white">
              <Bell className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
              <span>آخر الإشعارات والتعميمات</span>
            </div>
            {onOpenNotifications && (
              <button
                type="button"
                onClick={onOpenNotifications}
                className="text-xs font-bold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
              >
                فتح الكل
              </button>
            )}
          </div>

          {recentAlerts.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400">
              لا توجد تنبيهات جديدة حالياً.
            </div>
          ) : (
            <div className="space-y-2">
              {recentAlerts.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onOpenNotifications?.()}
                  className={`w-full px-3.5 py-2.5 rounded-xl border text-right transition-colors cursor-pointer ${
                    item.unread
                      ? 'bg-blue-50/70 dark:bg-blue-950/30 border-blue-200 dark:border-blue-800'
                      : 'bg-slate-50/80 dark:bg-slate-800/50 border-slate-200/70 dark:border-slate-800 hover:border-blue-400'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                      {item.title}
                    </span>
                    <span className="text-[10px] text-slate-400 shrink-0 tabular-nums">
                      {new Date(item.createdAt).toLocaleDateString('ar-EG', {
                        day: 'numeric',
                        month: 'short',
                      })}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                    {item.message}
                  </p>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Tawjihi 2009 Roadmap Section (Step 3 Interactive CTA wired to ChallengesView) */}
      <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111625] p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Compass className="w-5 h-5 text-blue-600 dark:text-blue-400" />
            <h3 className="font-bold text-base text-slate-900 dark:text-white">
              خارطة طريق منصة Arixon لجيل 2009
            </h3>
          </div>
          <span className="text-xs font-medium text-blue-700 dark:text-blue-300">
            منظومة متكاملة
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
          <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-2 mb-1.5">
              <span className="flex items-center justify-center w-5 h-5 rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-400 text-xs font-bold">
                ✓
              </span>
              <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                1. الهوية وتأمين الحساب
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              توثيق Google الحقيقي، ملف شخصي آمن ومحفوظ في Firebase، ودعم الوضعين الفاتح والداكن.
            </p>
          </div>

          <button
            type="button"
            onClick={() => onNavigate('exams')}
            className="p-3.5 rounded-2xl bg-blue-50/50 dark:bg-blue-950/20 border border-blue-200 dark:border-blue-800 hover:border-blue-400 text-right transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2 mb-1.5">
              <span className="flex items-center justify-center w-5 h-5 rounded-full bg-blue-600 text-white text-xs font-bold">
                ✓
              </span>
              <span className="text-xs font-bold text-blue-800 dark:text-blue-300">
                2. محرك الامتحانات التنافسية
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              بنك أسئلة الوزارة لجيل 2009، توقيت ذكي، تصحيح فوري وشرح تفصيلي لكل مسألة.
            </p>
          </button>

          <button
            id="roadmap-step3-challenges-cta"
            type="button"
            onClick={() => onNavigate('challenges')}
            className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 hover:border-blue-500 text-right transition-colors cursor-pointer group"
          >
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <div className="flex items-center gap-2">
                <Calendar className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <span className="text-xs font-bold text-slate-900 dark:text-white group-hover:text-blue-600 dark:group-hover:text-blue-400">
                  3. التحديات والمواجهات
                </span>
              </div>
              <ArrowLeft className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              منافسات مباشرة مع الأصدقاء، دوري المحافظات، وشارات الإنجاز للمتفوقين.
            </p>
          </button>
        </div>
      </div>
    </div>
  );
};
