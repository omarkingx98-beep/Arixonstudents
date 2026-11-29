import React, { useEffect, useMemo, useState } from 'react';
import {
  Flame,
  Trophy,
  Swords,
  Award,
  MapPin,
  Plus,
  Check,
  X,
  Loader2,
  ArrowLeft,
  Shield,
  Target,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import {
  fetchActiveChallenges,
  fetchMyDuels,
  createDuel,
  respondToDuel,
  submitDuelScore,
  computeUserBadges,
  type AchievementBadge,
} from '../lib/duelService';
import {
  fetchGovernoratesLeague,
  getExamsList,
  getUserExamHistory,
} from '../lib/examService';
import { getFriendsList } from '../lib/friendService';
import type {
  Challenge,
  DuelChallenge,
  Exam,
  ExamAttempt,
  FriendItem,
  LeagueCityEntry,
  NavigationTab,
} from '../types';

interface ChallengesViewProps {
  onNavigate: (tab: NavigationTab) => void;
}

export const ChallengesView: React.FC<ChallengesViewProps> = ({ onNavigate }) => {
  const { profile } = useAuth();
  const { language } = useLanguage();

  const [subTab, setSubTab] = useState<'challenges' | 'duels' | 'league' | 'badges'>('challenges');
  const [challenges, setChallenges] = useState<Challenge[]>([]);
  const [duels, setDuels] = useState<DuelChallenge[]>([]);
  const [leagueCities, setLeagueCities] = useState<LeagueCityEntry[]>([]);
  const [friends, setFriends] = useState<FriendItem[]>([]);
  const [exams, setExams] = useState<Exam[]>([]);
  const [attempts, setAttempts] = useState<ExamAttempt[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  // Create Duel Modal
  const [isInviteOpen, setIsInviteOpen] = useState(false);
  const [selectedFriendUid, setSelectedFriendUid] = useState('');
  const [selectedExamId, setSelectedExamId] = useState('');
  const [isSubmittingDuel, setIsSubmittingDuel] = useState(false);
  const [duelFeedback, setDuelFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [busyDuelId, setBusyDuelId] = useState<string | null>(null);

  const loadData = async () => {
    if (!profile?.uid) return;
    setIsLoading(true);
    try {
      const branch = profile.branch === 'أدبي' ? 'أدبي' : profile.branch === 'علمي' ? 'علمي' : 'all';
      const [chList, dList, lCities, fList, exList, hist] = await Promise.all([
        fetchActiveChallenges(),
        fetchMyDuels(profile.uid),
        fetchGovernoratesLeague(branch),
        getFriendsList(profile.uid),
        getExamsList('all', profile.uid, branch),
        getUserExamHistory(profile.uid),
      ]);
      setChallenges(Array.isArray(chList) ? chList : []);
      setDuels(Array.isArray(dList) ? dList : []);
      setLeagueCities(Array.isArray(lCities) ? lCities : []);
      setFriends(Array.isArray(fList) ? fList : []);
      setExams(Array.isArray(exList) ? exList : []);
      setAttempts(Array.isArray(hist) ? hist : []);
      if (Array.isArray(fList) && fList.length > 0 && !selectedFriendUid) setSelectedFriendUid(fList[0].uid);
      if (Array.isArray(exList) && exList.length > 0 && !selectedExamId) setSelectedExamId(exList[0].id);
    } catch (err) {
      console.warn('[ChallengesView] load warning:', err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [profile?.uid, profile?.branch]);

  const duelsWon = useMemo(() => {
    if (!profile?.uid) return 0;
    return duels.filter((d) => d.status === 'completed' && d.winnerId === profile.uid).length;
  }, [duels, profile?.uid]);

  const badges: AchievementBadge[] = useMemo(
    () => computeUserBadges(profile, duelsWon),
    [profile, duelsWon]
  );

  const attemptByExamId = useMemo(() => {
    const map = new Map<string, ExamAttempt>();
    for (const a of attempts) {
      if (a.status === 'submitted' || a.status === 'submitted_pending') {
        map.set(a.examId, a);
      }
    }
    return map;
  }, [attempts]);

  const handleCreateDuel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile?.uid || !selectedFriendUid || !selectedExamId) return;
    const friend = friends.find((f) => f.uid === selectedFriendUid);
    const exam = exams.find((ex) => ex.id === selectedExamId);
    if (!friend || !exam) return;

    const myAttempt = attemptByExamId.get(exam.id);
    const myScore = myAttempt ? Number(myAttempt.pointsEarned ?? myAttempt.score ?? 0) : null;

    try {
      setIsSubmittingDuel(true);
      setDuelFeedback(null);
      const created = await createDuel({
        challengerId: profile.uid,
        challengerName: profile.displayName || profile.username,
        opponentId: friend.uid,
        opponentName: friend.displayName || friend.username,
        examId: exam.id,
        examTitle: exam.title,
        challengerScore: myScore,
      });
      setDuels((prev) => [created, ...prev]);
      setIsInviteOpen(false);
      setDuelFeedback({
        type: 'success',
        message: myScore !== null
          ? `تم إرسال التحدي إلى ${friend.displayName} مع تثبيت نتيجتك الرسمية (${myScore} نقطة).`
          : `تم إرسال دعوة التحدي إلى ${friend.displayName}! أكمل الامتحان لتسجيل نتيجتك.`,
      });
    } catch (err: any) {
      setDuelFeedback({ type: 'error', message: err?.message || 'تعذر إنشاء المواجهة.' });
    } finally {
      setIsSubmittingDuel(false);
    }
  };

  const handleRespondDuel = async (duelId: string, action: 'accept' | 'decline') => {
    try {
      setBusyDuelId(duelId);
      const updated = await respondToDuel(duelId, action);
      setDuels((prev) =>
        prev.map((d) =>
          d.id === duelId ? updated || { ...d, status: action === 'accept' ? 'active' : 'declined' } : d
        )
      );
    } catch (err: any) {
      setDuelFeedback({ type: 'error', message: err?.message || 'تعذر تحديث حالة المواجهة.' });
    } finally {
      setBusyDuelId(null);
    }
  };

  const handleSyncCompletedScore = async (duel: DuelChallenge) => {
    const myAttempt = attemptByExamId.get(duel.examId);
    if (!myAttempt) {
      onNavigate('exams');
      return;
    }
    const scoreVal = Number(myAttempt.pointsEarned ?? myAttempt.score ?? 0);
    try {
      setBusyDuelId(duel.id);
      const updated = await submitDuelScore(duel.id, scoreVal);
      if (updated) {
        setDuels((prev) => prev.map((d) => (d.id === duel.id ? updated : d)));
        setDuelFeedback({ type: 'success', message: `تم تثبيت نتيجتك الرسمية (${scoreVal} نقطة) في المواجهة.` });
      }
    } catch {
      setDuelFeedback({ type: 'error', message: 'تعذر مزامنة نتيجتك مع المواجهة.' });
    } finally {
      setBusyDuelId(null);
    }
  };

  const derivedStreakDays = useMemo(() => {
    const profileStreak = Number(profile?.streakDays || 0);
    if (profileStreak > 0) return profileStreak;
    const dayKeys = Array.from(
      new Set(
        attempts
          .filter((a) => a.status === 'submitted' || a.status === 'submitted_pending')
          .map((a) => String(a.submittedAt || a.startedAt || '').slice(0, 10))
          .filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k))
      )
    ).sort((a, b) => b.localeCompare(a));
    if (dayKeys.length === 0) return 0;
    let count = 1;
    for (let i = 1; i < dayKeys.length; i++) {
      const prevMs = new Date(dayKeys[i - 1]).getTime();
      const curMs = new Date(dayKeys[i]).getTime();
      if (Math.round((prevMs - curMs) / 86400000) === 1) count++;
      else break;
    }
    return count;
  }, [profile?.streakDays, attempts]);

  const streakDays = derivedStreakDays;
  const unlockedCount = badges.filter((b) => b.unlocked).length;

  return (
    <div id="challenges-view" className="space-y-6 pb-20 md:pb-8">
      {/* Header + Streak Summary */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111625]">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Swords className="w-6 h-6 text-blue-600 dark:text-blue-400" />
            <span>{language === 'en' ? 'Challenges, Duels & League' : 'التحديات والمواجهات والدوري'}</span>
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
            نافس أصدقاءك بنتائجك الرسمية في الامتحانات (محاولة واحدة فقط)، وارفع ترتيب محافظتك.
          </p>
        </div>

        <div className="flex items-center gap-4 shrink-0">
          <div className="px-3.5 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 text-right">
            <div className="text-[11px] text-amber-700 dark:text-amber-300 font-semibold flex items-center gap-1">
              <Flame className="w-3.5 h-3.5" />
              <span>سلسلة الالتزام</span>
            </div>
            <div className="text-lg font-bold text-slate-900 dark:text-white tabular-nums">
              {streakDays} يوم
            </div>
          </div>

          <div className="px-3.5 py-2 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900/60 text-right">
            <div className="text-[11px] text-blue-700 dark:text-blue-300 font-semibold flex items-center gap-1">
              <Award className="w-3.5 h-3.5" />
              <span>الأوسمة</span>
            </div>
            <div className="text-lg font-bold text-slate-900 dark:text-white tabular-nums">
              {unlockedCount} / {badges.length}
            </div>
          </div>
        </div>
      </div>

      {/* Navigation Sub-tabs */}
      <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-slate-800/70 w-fit">
        {[
          { id: 'challenges' as const, label: 'التحديات النشطة' },
          { id: 'duels' as const, label: `مواجهات الأصدقاء (${duels.length})` },
          { id: 'league' as const, label: 'دوري المحافظات' },
          { id: 'badges' as const, label: 'شارات الإنجاز' },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setSubTab(tab.id)}
            className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              subTab === tab.id
                ? 'bg-white dark:bg-[#111625] text-blue-600 dark:text-blue-400 shadow-xs'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {duelFeedback && (
        <div
          className={`px-4 py-3 rounded-xl border text-xs font-bold flex items-center justify-between gap-2 ${
            duelFeedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
              : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-red-700 dark:text-red-300'
          }`}
        >
          <span>{duelFeedback.message}</span>
          <button type="button" onClick={() => setDuelFeedback(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {isLoading ? (
        <div className="py-16 flex flex-col items-center justify-center gap-2 text-xs text-slate-400">
          <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
          <span>جارٍ تحميل التحديات والدوري...</span>
        </div>
      ) : (
        <>
          {/* TAB 1: Active Challenges */}
          {subTab === 'challenges' && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {challenges.map((ch) => (
                <div
                  key={ch.id}
                  className="p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111625] flex flex-col justify-between gap-4"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-[11px] font-bold text-blue-600 dark:text-blue-400">
                      <span className="inline-flex items-center gap-1">
                        <Target className="w-3.5 h-3.5" />
                        <span>تحدٍ أسبوعي</span>
                      </span>
                      <span className="tabular-nums">+{ch.points} نقطة</span>
                    </div>
                    <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                      {ch.title}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                      {ch.description}
                    </p>
                  </div>

                  <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-slate-400 tabular-nums">
                      ينتهي {new Date(ch.endAt).toLocaleDateString('ar-EG')}
                    </span>
                    <button
                      type="button"
                      onClick={() => onNavigate('exams')}
                      className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 font-bold hover:underline cursor-pointer"
                    >
                      <span>تصفح الامتحانات</span>
                      <ArrowLeft className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* TAB 2: 1v1 Friend Duels */}
          {subTab === 'duels' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  تعتمد المواجهات على درجتك الرسمية في المحاولة الوحيدة لكل امتحان دون أي إعادة.
                </p>
                <button
                  type="button"
                  onClick={() => setIsInviteOpen(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer shrink-0"
                >
                  <Plus className="w-4 h-4" />
                  <span>تحدّي صديق</span>
                </button>
              </div>

              {duels.length === 0 ? (
                <div className="py-12 px-4 text-center rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111625] space-y-2">
                  <Swords className="w-9 h-9 text-slate-300 dark:text-slate-600 mx-auto" />
                  <h3 className="text-sm font-bold text-slate-800 dark:text-white">لا توجد مواجهات بعد</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
                    اختر صديقاً من قائمتك وتحدّاه في أحد امتحاناتك المتاحة أو المنجزة.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {duels.map((duel) => {
                    const amChallenger = duel.challengerId === profile?.uid;
                    const myScore = amChallenger ? duel.challengerScore : duel.opponentScore;
                    const rivalName = amChallenger ? duel.opponentName : duel.challengerName;
                    const rivalScore = amChallenger ? duel.opponentScore : duel.challengerScore;
                    const myCompletedAttempt = attemptByExamId.get(duel.examId);
                    const isWinner = duel.status === 'completed' && duel.winnerId === profile?.uid;

                    return (
                      <div
                        key={duel.id}
                        className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111625] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="space-y-1">
                          <div className="text-xs font-bold text-blue-600 dark:text-blue-400">
                            {duel.examTitle}
                          </div>
                          <div className="text-sm font-bold text-slate-900 dark:text-white">
                            أنت ضد {rivalName}
                          </div>
                          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                            <span>نتيجتك: {myScore !== null ? `${myScore} نقطة` : 'بانتظار الحل'}</span>
                            <span aria-hidden="true">·</span>
                            <span>نتيجة {rivalName}: {rivalScore !== null ? `${rivalScore} نقطة` : 'بانتظار الحل'}</span>
                            <span aria-hidden="true">·</span>
                            <span>
                              {duel.status === 'pending' && 'بانتظار القبول'}
                              {duel.status === 'active' && 'مواجهة جارية'}
                              {duel.status === 'declined' && 'مرفوضة'}
                              {duel.status === 'completed' && (
                                duel.winnerId === 'draw' ? 'تعادل' : isWinner ? 'فزت بالمواجهة' : `فاز ${rivalName}`
                              )}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {duel.status === 'pending' && !amChallenger && (
                            <>
                              <button
                                type="button"
                                disabled={busyDuelId === duel.id}
                                onClick={() => handleRespondDuel(duel.id, 'accept')}
                                className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
                              >
                                <Check className="w-3.5 h-3.5" />
                                <span>قبول</span>
                              </button>
                              <button
                                type="button"
                                disabled={busyDuelId === duel.id}
                                onClick={() => handleRespondDuel(duel.id, 'decline')}
                                className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-bold cursor-pointer"
                              >
                                رفض
                              </button>
                            </>
                          )}

                          {(duel.status === 'active' || (duel.status === 'pending' && amChallenger)) && myScore === null && (
                            myCompletedAttempt ? (
                              <button
                                type="button"
                                disabled={busyDuelId === duel.id}
                                onClick={() => handleSyncCompletedScore(duel)}
                                className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer"
                              >
                                تثبيت نتيجتي ({myCompletedAttempt.pointsEarned ?? myCompletedAttempt.score ?? 0})
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => onNavigate('exams')}
                                className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer"
                              >
                                حل الامتحان الآن
                              </button>
                            )
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 3: Governorates League */}
          {subTab === 'league' && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111625] overflow-hidden">
              <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
                <div className="flex items-center gap-2 font-bold text-sm text-slate-900 dark:text-white">
                  <MapPin className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  <span>ترتيب المحافظات ({profile?.branch || 'الكل'})</span>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('leaderboard')}
                  className="text-xs font-bold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                >
                  عرض لوحة الصدارة الكاملة
                </button>
              </div>

              {(!Array.isArray(leagueCities) || leagueCities.length === 0) ? (
                <div className="p-10 text-center text-xs text-slate-400">
                  لا توجد بيانات كافية لدوري المحافظات في هذا المسار بعد.
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {leagueCities.map((city) => (
                    <div key={city.city} className="p-4 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center font-bold text-xs text-slate-700 dark:text-slate-200 tabular-nums shrink-0">
                          #{city.rank}
                        </span>
                        <div className="min-w-0">
                          <div className="font-bold text-sm text-slate-900 dark:text-white truncate">
                            {city.city}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                            {city.studentsCount} طالب · المتصدر: {city.topStudentName} ({city.topStudentPoints})
                          </div>
                        </div>
                      </div>
                      <div className="text-left shrink-0 tabular-nums">
                        <div className="text-sm font-bold text-blue-600 dark:text-blue-400">
                          {city.totalPoints.toLocaleString()}
                        </div>
                        <div className="text-[10px] text-slate-400">متوسط {city.avgPoints}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 4: Achievement Badges */}
          {subTab === 'badges' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {badges.map((badge) => {
                const pct = badge.target > 0 ? Math.min(100, Math.round((badge.progress / badge.target) * 100)) : 0;
                return (
                  <div
                    key={badge.id}
                    className={`p-4 rounded-2xl border space-y-3 ${
                      badge.unlocked
                        ? 'bg-white dark:bg-[#111625] border-emerald-300 dark:border-emerald-800/70'
                        : 'bg-slate-50/70 dark:bg-slate-900/40 border-slate-200 dark:border-slate-800 opacity-85'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <div
                          className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                            badge.unlocked
                              ? 'bg-emerald-600 text-white'
                              : 'bg-slate-200 dark:bg-slate-800 text-slate-500'
                          }`}
                        >
                          {badge.unlocked ? <Trophy className="w-5 h-5" /> : <Shield className="w-5 h-5" />}
                        </div>
                        <div>
                          <h4 className="font-bold text-sm text-slate-900 dark:text-white">
                            {badge.titleAr}
                          </h4>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            {badge.descriptionAr}
                          </p>
                        </div>
                      </div>
                      <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                        {badge.unlocked ? 'مفتوحة' : `${pct}%`}
                      </span>
                    </div>

                    <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${badge.unlocked ? 'bg-emerald-500' : 'bg-blue-600'}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* Invite Friend Modal */}
      {isInviteOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-3xl bg-white dark:bg-[#111625] border border-slate-200 dark:border-slate-800 p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <h3 className="font-bold text-base text-slate-900 dark:text-white">دعوة صديق لمواجهة 1v1</h3>
              <button
                type="button"
                onClick={() => setIsInviteOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {friends.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-500 space-y-3">
                <p>تحتاج لإضافة صديق واحد على الأقل قبل إرسال دعوة مواجهة.</p>
                <button
                  type="button"
                  onClick={() => {
                    setIsInviteOpen(false);
                    onNavigate('leaderboard');
                  }}
                  className="px-4 py-2 rounded-xl bg-blue-600 text-white font-bold cursor-pointer"
                >
                  البحث وإضافة أصدقاء
                </button>
              </div>
            ) : (
              <form onSubmit={handleCreateDuel} className="space-y-3.5">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    اختر الصديق
                  </label>
                  <select
                    value={selectedFriendUid}
                    onChange={(e) => setSelectedFriendUid(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#182032] text-xs sm:text-sm"
                  >
                    {friends.map((f) => (
                      <option key={f.uid} value={f.uid}>
                        {f.displayName} (@{f.username})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    الامتحان المعتمد للمقارنة
                  </label>
                  <select
                    value={selectedExamId}
                    onChange={(e) => setSelectedExamId(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#182032] text-xs sm:text-sm"
                  >
                    {exams.map((ex) => (
                      <option key={ex.id} value={ex.id}>
                        {ex.title} ({ex.subjectNameAr})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setIsInviteOpen(false)}
                    className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-bold text-slate-600 dark:text-slate-300 cursor-pointer"
                  >
                    إلغاء
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmittingDuel || !selectedFriendUid || !selectedExamId}
                    className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white text-xs font-bold cursor-pointer"
                  >
                    {isSubmittingDuel ? 'جارٍ الإرسال...' : 'إرسال التحدي'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
