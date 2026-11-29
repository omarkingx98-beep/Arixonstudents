import React, { useState, useEffect, useRef } from 'react';
import type { ExamAttempt, QuestionReview } from '../types';
import { fetchLeaderboard } from '../lib/firebase';
import { getAttemptById, getAttemptReviews } from '../lib/examService';
import { normalizeAttemptMetrics } from '../lib/attemptMetrics';
import { useOffline } from '../context/OfflineContext';
import { 
  Trophy, 
  CheckCircle2, 
  XCircle, 
  HelpCircle, 
  Clock, 
  Award, 
  ArrowRight, 
  FileText, 
  RefreshCw,
  WifiOff,
  Sparkles,
  AlertCircle
} from 'lucide-react';

interface ExamResultsViewProps {
  attempt: ExamAttempt;
  userId: string;
  onReviewAnswers: () => void;
  onBackToExams: () => void;
  onAttemptUpdated?: (updatedAttempt: ExamAttempt) => void;
}

export const ExamResultsView: React.FC<ExamResultsViewProps> = ({
  attempt,
  userId,
  onReviewAnswers,
  onBackToExams,
  onAttemptUpdated,
}) => {
  const { isOnline, isSyncing, syncAttemptNow } = useOffline();
  const [resolvedAttempt, setResolvedAttempt] = useState<ExamAttempt>(attempt);
  const [loadedReviews, setLoadedReviews] = useState<QuestionReview[]>(
    Array.isArray(attempt.reviews) ? attempt.reviews : []
  );
  const [userRank, setUserRank] = useState<number | null>(null);
  const [isLoadingReviews, setIsLoadingReviews] = useState<boolean>(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [syncSuccessMsg, setSyncSuccessMsg] = useState<string | null>(null);
  const autoHealedAttemptIdRef = useRef<string | null>(null);

  useEffect(() => {
    setResolvedAttempt(attempt);
    setLoadedReviews(Array.isArray(attempt.reviews) ? attempt.reviews : []);
    setSyncError(null);
  }, [attempt]);

  // Listen to global sync completion events for this attempt
  useEffect(() => {
    const handler = (ev: Event) => {
      const detail = (ev as CustomEvent)?.detail;
      if (detail?.attempt && detail.attempt.id === resolvedAttempt.id) {
        setResolvedAttempt(detail.attempt);
        if (Array.isArray(detail.attempt.reviews)) {
          setLoadedReviews(detail.attempt.reviews);
        }
        onAttemptUpdated?.(detail.attempt);
      }
    };
    window.addEventListener('arixon:offline-sync-complete', handler);
    return () => window.removeEventListener('arixon:offline-sync-complete', handler);
  }, [resolvedAttempt.id, onAttemptUpdated]);

  // Ensure reviews are loaded/repaired so Results and Review ALWAYS come from the same source of truth
  useEffect(() => {
    let isMounted = true;
    const metricsPre = normalizeAttemptMetrics(resolvedAttempt, loadedReviews);
    if (loadedReviews.length === 0 || metricsPre.needsSyncOrRepair || (metricsPre.score === 0 && isOnline)) {
      setIsLoadingReviews(true);
      Promise.all([
        getAttemptReviews(resolvedAttempt.id, userId),
        metricsPre.score === 0 ? getAttemptById(resolvedAttempt.id, userId) : Promise.resolve(null),
      ])
        .then(([revs, freshAttempt]) => {
          if (!isMounted) return;
          if (freshAttempt) {
            const nextReviews = Array.isArray(revs) && revs.length > 0 ? revs : (freshAttempt.reviews || []);
            const merged = { ...resolvedAttempt, ...freshAttempt, reviews: nextReviews };
            setResolvedAttempt(merged);
            if (nextReviews.length > 0) setLoadedReviews(nextReviews);
            onAttemptUpdated?.(merged);
          } else if (Array.isArray(revs) && revs.length > 0) {
            setLoadedReviews(revs);
            onAttemptUpdated?.({ ...resolvedAttempt, reviews: revs });
          }
        })
        .catch(() => {})
        .finally(() => {
          if (isMounted) setIsLoadingReviews(false);
        });
    }
    return () => {
      isMounted = false;
    };
  }, [resolvedAttempt.id, userId, isOnline]);

  const metrics = normalizeAttemptMetrics(resolvedAttempt, loadedReviews);
  const isProvisional = metrics.isProvisional;
  const showSyncAction = Boolean((isProvisional || metrics.needsSyncOrRepair) && isOnline);

  const handleManualSync = async (silent = false) => {
    setSyncError(null);
    if (!silent) setSyncSuccessMsg(null);
    try {
      const updated = await syncAttemptNow(
        {
          ...resolvedAttempt,
          ...(loadedReviews.length > 0 ? { reviews: loadedReviews } : {}),
        },
        { silent }
      );
      if (updated) {
        setResolvedAttempt(updated);
        if (Array.isArray(updated.reviews) && updated.reviews.length > 0) {
          setLoadedReviews(updated.reviews);
        }
        onAttemptUpdated?.(updated);
        if (!silent) {
          const updatedMetrics = normalizeAttemptMetrics(updated, updated.reviews);
          setSyncSuccessMsg(
            `تمت المزامنة بنجاح: نتيجتك ${updatedMetrics.score}% (${updatedMetrics.correctCount} من ${updatedMetrics.totalQuestions})`
          );
        }
      }
    } catch (err: any) {
      if (!silent) {
        setSyncError(err?.message || 'تعذرت المزامنة مع الخادم. حاول مرة أخرى.');
      }
    }
  };

  // Auto-sync / self-heal broken or pending attempt silently once when online
  useEffect(() => {
    if (!isOnline || isSyncing) return;
    if (!metrics.isProvisional && !metrics.needsSyncOrRepair) return;
    if (autoHealedAttemptIdRef.current === resolvedAttempt.id) return;
    autoHealedAttemptIdRef.current = resolvedAttempt.id;
    void handleManualSync(true);
  }, [isOnline, isSyncing, resolvedAttempt.id, metrics.isProvisional, metrics.needsSyncOrRepair]);

  // Fetch real rank from leaderboard only when online and confirmed
  useEffect(() => {
    if (isProvisional || !isOnline) return;
    let isMounted = true;
    async function loadRank() {
      try {
        const entries = await fetchLeaderboard('all');
        if (isMounted) {
          const matchIndex = entries.findIndex(e => e.uid === userId);
          setUserRank(matchIndex !== -1 ? matchIndex + 1 : null);
        }
      } catch (err) {
        console.warn('Could not fetch user rank:', err);
      }
    }
    loadRank();
    return () => {
      isMounted = false;
    };
  }, [userId, isProvisional, isOnline, metrics.score]);

  const accuratePercentage = metrics.score;
  const correctCount = metrics.correctCount;
  const wrongCount = metrics.wrongCount;
  const unansweredCount = metrics.unansweredCount;
  const pointsEarned = metrics.officialPointsEarned;
  const durationSeconds = metrics.durationSeconds;
  const totalExamQuestions = metrics.totalQuestions;

  const formatTimeSpent = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    if (mins === 0) return `${secs} ثانية`;
    return `${mins} دقيقة و ${secs} ثانية`;
  };

  const getPerformanceMessage = (scoreValue: number) => {
    if (scoreValue >= 90) return { title: 'أداء أسطوري استثنائي!', badge: 'ممتاز مرتفع', color: 'text-emerald-600 dark:text-emerald-400' };
    if (scoreValue >= 75) return { title: 'أداء رائع ومتقدم جداً!', badge: 'جيد جداً', color: 'text-blue-600 dark:text-blue-400' };
    if (scoreValue >= 50) return { title: 'بداية جيدة ومبشرة!', badge: 'ناجح', color: 'text-amber-600 dark:text-amber-400' };
    return { title: 'فرصة رائعة للمراجعة والتعلم!', badge: 'يحتاج تدريب', color: 'text-rose-600 dark:text-rose-400' };
  };

  const performance = getPerformanceMessage(accuratePercentage);

  return (
    <div className="max-w-2xl mx-auto px-4 py-8 space-y-6 animate-fadeIn pb-24 md:pb-12">
      {/* Header Badge */}
      <div className="text-center space-y-2">
        {isProvisional ? (
          <div className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-200 border border-amber-300 dark:border-amber-800 font-bold text-xs">
            <WifiOff className="w-3.5 h-3.5" />
            <span>نتيجة مبدئية، تُثبَّت عند الاتصال</span>
          </div>
        ) : (
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 font-bold text-xs">
            <Sparkles className="w-3.5 h-3.5" />
            <span>تم تسجيل نتيجة الامتحان بنجاح</span>
          </div>
        )}
        <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
          نتيجة الامتحان
        </h1>
        <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
          {resolvedAttempt.examTitle || 'امتحان أريكسون'}
        </p>
      </div>

      {/* Main Radial Score Card */}
      <div 
        id="exam-result-score-card"
        className="p-6 sm:p-8 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm text-center space-y-5"
      >
        {(isLoadingReviews || (isSyncing && isProvisional)) && accuratePercentage === 0 && correctCount === 0 ? (
          <div className="py-10 space-y-3">
            <RefreshCw className="w-10 h-10 animate-spin text-blue-600 mx-auto" />
            <p className="text-sm font-bold text-slate-800 dark:text-slate-200">
              جاري مزامنة النتيجة وحساب الدرجات الرسمية...
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              لحظات وسيتم عرض نتيجتك الدقيقة وتفاصيل المراجعة.
            </p>
          </div>
        ) : (
        <>
        <div className="relative w-36 h-36 mx-auto flex items-center justify-center">
          <svg className="w-full h-full transform -rotate-90" viewBox="0 0 100 100">
            <circle
              cx="50"
              cy="50"
              r="42"
              className="stroke-slate-100 dark:stroke-slate-800"
              strokeWidth="8"
              fill="transparent"
            />
            <circle
              cx="50"
              cy="50"
              r="42"
              className={`${isProvisional ? 'stroke-amber-500' : 'stroke-blue-600'} transition-all duration-1000 ease-out`}
              strokeWidth="8"
              strokeDasharray="264"
              strokeDashoffset={264 - (264 * accuratePercentage) / 100}
              strokeLinecap="round"
              fill="transparent"
            />
          </svg>

          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <span className="text-3xl sm:text-4xl font-black text-slate-900 dark:text-white tabular-nums">
              {accuratePercentage}%
            </span>
            <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              {correctCount} من {totalExamQuestions} إجابة صحيحة
            </span>
            {metrics.totalMarks > 0 && (
              <span className="text-[10px] text-blue-600 dark:text-blue-400 font-bold mt-0.5">
                {metrics.earnedMarks} من {metrics.totalMarks} علامة
              </span>
            )}
          </div>
        </div>
        </>
        )}

        <div>
          <h2 className={`text-lg sm:text-xl font-bold ${performance.color}`}>
            {performance.title}
          </h2>
          <span className="inline-block mt-1 text-xs font-semibold px-2.5 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
            التقييم: {performance.badge}
          </span>
        </div>

        {/* 4 Stats Highlights Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
          <div className="p-3.5 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-100 dark:border-emerald-900/40 text-center">
            <div className="flex items-center justify-center gap-1 text-emerald-600 dark:text-emerald-400 mb-1">
              <CheckCircle2 className="w-4 h-4" />
              <span className="text-xs font-bold">صحيحة</span>
            </div>
            <div className="text-lg font-bold text-emerald-700 dark:text-emerald-300">
              {correctCount}
            </div>
          </div>

          <div className="p-3.5 rounded-2xl bg-rose-50/70 dark:bg-rose-950/30 border border-rose-100 dark:border-rose-900/40 text-center">
            <div className="flex items-center justify-center gap-1 text-rose-600 dark:text-rose-400 mb-1">
              <XCircle className="w-4 h-4" />
              <span className="text-xs font-bold">خاطئة</span>
            </div>
            <div className="text-lg font-bold text-rose-700 dark:text-rose-300">
              {wrongCount}
            </div>
          </div>

          <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800 text-center">
            <div className="flex items-center justify-center gap-1 text-slate-500 dark:text-slate-400 mb-1">
              <HelpCircle className="w-4 h-4" />
              <span className="text-xs font-bold">غير مجابة</span>
            </div>
            <div className="text-lg font-bold text-slate-700 dark:text-slate-300">
              {unansweredCount}
            </div>
          </div>

          <div className="p-3.5 rounded-2xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-100 dark:border-amber-900/40 text-center">
            <div className="flex items-center justify-center gap-1 text-amber-600 dark:text-amber-400 mb-1">
              <Award className="w-4 h-4" />
              <span className="text-xs font-bold">النقاط</span>
            </div>
            {isProvisional ? (
              <div className="text-xs font-bold text-amber-700 dark:text-amber-300 pt-1">
                بانتظار التثبيت (+{metrics.pointsEarned})
              </div>
            ) : (
              <div className="text-lg font-bold text-amber-700 dark:text-amber-300">
                +{pointsEarned}
              </div>
            )}
          </div>
        </div>

        {/* Time spent */}
        <div className="flex items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400 pt-1">
          <Clock className="w-4 h-4 text-slate-400" />
          <span>الوقت المستغرق: {formatTimeSpent(durationSeconds)}</span>
        </div>

        {syncSuccessMsg && (
          <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs font-bold flex items-center justify-center gap-1.5">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{syncSuccessMsg}</span>
          </div>
        )}

        {syncError && (
          <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-bold flex items-center justify-center gap-1.5">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{syncError}</span>
          </div>
        )}

        {showSyncAction && (
          <div className="pt-2">
            <button
              id="results-sync-now-btn"
              type="button"
              onClick={() => void handleManualSync(false)}
              disabled={isSyncing}
              className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>{isSyncing ? 'جارٍ المزامنة...' : 'مزامنة الآن'}</span>
            </button>
          </div>
        )}
      </div>

      {/* Real Ranking Section */}
      <div 
        id="exam-ranking-section"
        className="p-5 sm:p-6 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm"
      >
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-amber-100 dark:bg-amber-900/50 flex items-center justify-center text-amber-600 dark:text-amber-400">
              <Trophy className="w-4 h-4" />
            </div>
            <h3 className="font-bold text-base text-slate-900 dark:text-white">
              ترتيبك
            </h3>
          </div>
          <span className="text-xs font-medium text-slate-400">
            لوحة الصدارة العامة
          </span>
        </div>

        <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-100 dark:border-slate-800">
          {isProvisional ? (
            <p className="text-xs sm:text-sm text-amber-700 dark:text-amber-300 text-center py-1 font-medium">
              الترتيب الرسمي والنقاط تُحتسب وتُحدَّث تلقائياً على الخادم فور المزامنة عند الاتصال.
            </p>
          ) : !isOnline ? (
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 text-center py-1">
              يتطلب اتصالًا بالإنترنت لعرض ترتيبك الحالي.
            </p>
          ) : userRank !== null ? (
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-slate-700 dark:text-slate-300">
                أنت الآن في المركز:
              </span>
              <span className="text-xl font-extrabold text-blue-600 dark:text-blue-400 flex items-center gap-1">
                <span>#{userRank}</span>
                <span className="text-xs font-normal text-slate-400">على مستوى المنصة</span>
              </span>
            </div>
          ) : (
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 text-center py-1">
              سيظهر ترتيبك بعد تحديث لوحة الصدارة.
            </p>
          )}
        </div>
      </div>

      {/* Action Buttons */}
      <div className="space-y-3">
        <button
          id="review-answers-btn"
          onClick={onReviewAnswers}
          className="w-full py-3.5 px-5 rounded-2xl bg-blue-600 hover:bg-blue-700 active:scale-[0.99] text-white font-bold text-sm sm:text-base flex items-center justify-center gap-2 shadow-lg shadow-blue-500/25 transition-all cursor-pointer"
        >
          <FileText className="w-5 h-5" />
          <span>مراجعة الإجابات والحل النموذجي</span>
        </button>

        <button
          id="back-to-exams-btn"
          onClick={onBackToExams}
          className="w-full py-3 px-5 rounded-2xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold text-sm transition-colors cursor-pointer flex items-center justify-center gap-2"
        >
          <ArrowRight className="w-4 h-4" />
          <span>العودة لقائمة الامتحانات</span>
        </button>
      </div>
    </div>
  );
};
