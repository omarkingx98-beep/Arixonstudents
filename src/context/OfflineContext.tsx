import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { collection, doc, getDoc, getDocs, query, runTransaction, setDoc, where } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { useAuth } from './AuthContext';
import {
  deletePendingSubmission,
  getPendingSubmissionsForUser,
  upsertPendingSubmission,
  type PendingSubmissionRecord,
} from '../lib/offlineDb';
import { getSavedAnswersForAttempt } from '../lib/examService';
import { extractAnswersMapFromAttempt } from '../lib/attemptMetrics';
import { ensureExamResultNotification } from '../lib/notificationService';
import type { ExamAttempt, UserProfile } from '../types';

const BACKOFF_MS = [5000, 15000, 45000, 120000, 300000];

export interface SyncSuccessNotification {
  attemptId: string;
  examId: string;
  examTitle: string;
  score: number;
  pointsAwarded: number;
  message: string;
  syncedAt: number;
  attempt?: ExamAttempt;
}

interface OfflineContextType {
  isOnline: boolean;
  pendingSubmissions: PendingSubmissionRecord[];
  isSyncing: boolean;
  lastSyncNotification: SyncSuccessNotification | null;
  lastSyncError: string | null;
  dismissSyncNotification: () => void;
  clearSyncError: () => void;
  refreshPendingQueue: () => Promise<void>;
  syncNow: (forceAll?: boolean) => Promise<void>;
  syncAttemptNow: (attempt: ExamAttempt, options?: { silent?: boolean }) => Promise<ExamAttempt | null>;
}

const OfflineContext = createContext<OfflineContextType | undefined>(undefined);

async function syncClientSideFallbackIfNeeded(
  uid: string,
  serverResult: any
): Promise<void> {
  if (!serverResult?.requiresClientSync || !serverResult?.attempt) return;
  const gradedAttempt = serverResult.attempt;
  const attemptId = gradedAttempt.id;
  if (!attemptId) return;

  try {
    const attemptDocRef = doc(db, 'attempts', attemptId);
    await setDoc(
      attemptDocRef,
      {
        ...gradedAttempt,
        status: 'submitted',
        reviews: serverResult.reviews || gradedAttempt.reviews || [],
      },
      { merge: true }
    );
  } catch (err) {
    console.warn('[OfflineSync] Client fallback attempt write notice:', err);
  }

  if (serverResult.isFirstCompletion && gradedAttempt.pointsEarned > 0) {
    try {
      const userDocRef = doc(db, 'users', uid);
      await runTransaction(db, async (transaction) => {
        const uSnap = await transaction.get(userDocRef);
        if (uSnap.exists()) {
          const uData = uSnap.data() as UserProfile & { lastStreakDate?: string; streakDays?: number; completedExamIds?: string[] };
          const completedList: string[] = Array.isArray(uData.completedExamIds)
            ? uData.completedExamIds
            : [];
          if (completedList.includes(gradedAttempt.examId)) return;

          const todayStr = new Date().toISOString().slice(0, 10);
          const yesterdayStr = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
          const prevStreakDate = typeof uData.lastStreakDate === 'string' ? uData.lastStreakDate : '';
          const prevStreak = Number(uData.streakDays || 0);
          const nextStreakDays =
            prevStreakDate === todayStr
              ? Math.max(1, prevStreak)
              : prevStreakDate === yesterdayStr
                ? prevStreak + 1
                : 1;

          transaction.update(userDocRef, {
            totalPoints: (uData.totalPoints || 0) + gradedAttempt.pointsEarned,
            weeklyPoints: (uData.weeklyPoints || 0) + gradedAttempt.pointsEarned,
            monthlyPoints: (uData.monthlyPoints || 0) + gradedAttempt.pointsEarned,
            examsCompleted: (uData.examsCompleted || 0) + 1,
            correctAnswers: (uData.correctAnswers || 0) + (gradedAttempt.correctCount || 0),
            wrongAnswers: (uData.wrongAnswers || 0) + (gradedAttempt.wrongCount || 0),
            streakDays: nextStreakDays,
            lastStreakDate: todayStr,
            lastActiveAt: new Date().toISOString(),
            completedExamIds: [...completedList, gradedAttempt.examId],
            updatedAt: new Date().toISOString(),
          });
        }
      });

      const pubRef = doc(db, 'publicProfiles', uid);
      const uSnapAfter = await getDoc(userDocRef).catch(() => null);
      const uAfter = uSnapAfter?.exists() ? (uSnapAfter.data() as any) : null;
      const pubSnap = await getDoc(pubRef);
      const curPoints = pubSnap.exists() ? pubSnap.data().totalPoints || 0 : 0;
      const curWeekly = pubSnap.exists() ? pubSnap.data().weeklyPoints || 0 : 0;
      const curMonthly = pubSnap.exists() ? pubSnap.data().monthlyPoints || 0 : 0;
      const curExams = pubSnap.exists() ? pubSnap.data().examsCompleted || 0 : 0;
      const curCorrect = pubSnap.exists() ? pubSnap.data().correctAnswers || 0 : 0;
      const curWrong = pubSnap.exists() ? pubSnap.data().wrongAnswers || 0 : 0;
      await setDoc(
        pubRef,
        {
          uid,
          totalPoints: uAfter ? Number(uAfter.totalPoints || 0) : curPoints + gradedAttempt.pointsEarned,
          points: uAfter ? Number(uAfter.totalPoints || 0) : curPoints + gradedAttempt.pointsEarned,
          weeklyPoints: uAfter ? Number(uAfter.weeklyPoints || 0) : curWeekly + gradedAttempt.pointsEarned,
          monthlyPoints: uAfter ? Number(uAfter.monthlyPoints || 0) : curMonthly + gradedAttempt.pointsEarned,
          examsCompleted: uAfter ? Number(uAfter.examsCompleted || 0) : curExams + 1,
          correctAnswers: uAfter ? Number(uAfter.correctAnswers || 0) : curCorrect + (gradedAttempt.correctCount || 0),
          wrongAnswers: uAfter ? Number(uAfter.wrongAnswers || 0) : curWrong + (gradedAttempt.wrongCount || 0),
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );

      await ensureExamResultNotification({
        attemptId,
        userId: uid,
        examId: gradedAttempt.examId,
        examTitle: gradedAttempt.examTitle || 'الامتحان',
        score: Number(gradedAttempt.score || 0),
        correctCount: Number(gradedAttempt.correctCount || 0),
        totalQuestions: Number(gradedAttempt.questionCount || serverResult.reviews?.length || 0),
        pointsAwarded: Number(gradedAttempt.pointsEarned || 0),
      });
    } catch (err) {
      console.warn('[OfflineSync] Client fallback points sync notice:', err);
    }
  }
}

export const OfflineProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, refreshProfile } = useAuth();
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [pendingSubmissions, setPendingSubmissions] = useState<PendingSubmissionRecord[]>([]);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [lastSyncNotification, setLastSyncNotification] =
    useState<SyncSuccessNotification | null>(null);
  const [lastSyncError, setLastSyncError] = useState<string | null>(null);

  const syncingRef = useRef<boolean>(false);
  const uidRef = useRef<string | null>(null);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dismissedAttemptsRef = useRef<Set<string>>(new Set());

  uidRef.current = user?.uid || null;

  // Restore dismissed notification IDs from sessionStorage to prevent banner reappearance across tabs
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem('arixon_dismissed_sync_attempts');
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) {
          arr.forEach((id: string) => dismissedAttemptsRef.current.add(id));
        }
      }
    } catch {}
  }, []);

  const markAttemptNotificationDismissed = useCallback((attemptId: string) => {
    if (!attemptId) return;
    dismissedAttemptsRef.current.add(attemptId);
    try {
      const arr = Array.from(dismissedAttemptsRef.current);
      sessionStorage.setItem('arixon_dismissed_sync_attempts', JSON.stringify(arr));
    } catch {}
  }, []);

  const refreshPendingQueue = useCallback(async () => {
    const uid = uidRef.current;
    if (!uid) {
      setPendingSubmissions([]);
      return;
    }
    const items = await getPendingSubmissionsForUser(uid);
    setPendingSubmissions(items);
  }, []);

  // Request persistent storage so OS/browser is far less likely to evict downloaded exams
  useEffect(() => {
    if (!user?.uid) return;
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      navigator.storage.persist().catch(() => {});
    }
    void refreshPendingQueue();
  }, [user?.uid, refreshPendingQueue]);

  const dismissSyncNotification = useCallback(() => {
    if (lastSyncNotification?.attemptId) {
      markAttemptNotificationDismissed(lastSyncNotification.attemptId);
    }
    setLastSyncNotification(null);
  }, [lastSyncNotification, markAttemptNotificationDismissed]);

  useEffect(() => {
    if (!lastSyncNotification) return;
    const currentAttemptId = lastSyncNotification.attemptId;
    const timer = setTimeout(() => {
      if (currentAttemptId) {
        markAttemptNotificationDismissed(currentAttemptId);
      }
      setLastSyncNotification(null);
    }, 4000);
    return () => clearTimeout(timer);
  }, [lastSyncNotification, markAttemptNotificationDismissed]);

  const clearSyncError = useCallback(() => {
    setLastSyncError(null);
  }, []);

  const syncAttemptNow = useCallback(
    async (attempt: ExamAttempt, options?: { silent?: boolean }): Promise<ExamAttempt | null> => {
      const uid = uidRef.current;
      if (!uid) throw new Error('يرجى تسجيل الدخول لإتمام المزامنة.');
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        throw new Error('لا يوجد اتصال بالإنترنت حالياً. يرجى الاتصال بالإنترنت ثم إعادة المحاولة.');
      }
      if (syncingRef.current) return null;

      syncingRef.current = true;
      setIsSyncing(true);
      setLastSyncError(null);

      try {
        const idToken = auth.currentUser ? await auth.currentUser.getIdToken() : '';
        if (!idToken) {
          throw new Error('تعذر التحقق من جلسة المصادقة. أعد تسجيل الدخول وحاول مجدداً.');
        }

        const queue = await getPendingSubmissionsForUser(uid);
        const queuedItem = queue.find((item) => item.id === attempt.id);
        const subAnswers = await getSavedAnswersForAttempt(attempt.id).catch(() => ({}));
        const attemptAnswers = extractAnswersMapFromAttempt(attempt);
        const mergedAnswers = {
          ...subAnswers,
          ...attemptAnswers,
          ...(queuedItem?.answersMap || {}),
        };

        const startedAt = queuedItem?.startedAt || attempt.startedAt || new Date().toISOString();
        const endedAt = queuedItem?.endedAt || attempt.submittedAt || new Date().toISOString();
        let durationSeconds =
          queuedItem?.durationSeconds ||
          (attempt as any).durationUsed ||
          attempt.durationSeconds ||
          0;
        if (durationSeconds <= 0 && startedAt && endedAt) {
          const sMs = new Date(startedAt).getTime();
          const eMs = new Date(endedAt).getTime();
          if (!Number.isNaN(sMs) && !Number.isNaN(eMs) && eMs >= sMs) {
            durationSeconds = Math.max(1, Math.round((eMs - sMs) / 1000));
          }
        }

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 20000);

        const res = await fetch('/api/exams/grade', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            attemptId: attempt.id,
            source: attempt.id.startsWith('offline_') ? 'offline' : ((attempt as any).source || 'online'),
            examVersion: attempt.examVersion || queuedItem?.examVersion || 1,
            startedAt,
            endedAt,
            durationSeconds,
            answers: mergedAnswers,
            clientAttemptData: queuedItem?.clientAttemptData || {
              ...attempt,
              userId: uid,
              answers: mergedAnswers,
              durationUsed: durationSeconds,
              durationSeconds,
            },
          }),
          signal: controller.signal,
        });
        clearTimeout(timer);

        const json = await res.json().catch(() => ({}));
        if (!res.ok || (!json.ok && !json.success)) {
          const msg = json?.message || json?.error || `فشلت المزامنة مع الخادم (HTTP ${res.status})`;
          setLastSyncError(msg);
          throw new Error(msg);
        }

        await syncClientSideFallbackIfNeeded(uid, json);
        await deletePendingSubmission(attempt.id).catch(() => {});

        const gradedAttempt: ExamAttempt = {
          ...(json.attempt || attempt),
          id: attempt.id,
          status: 'submitted',
          isProvisional: false,
          reviews: json.reviews || json.attempt?.reviews || attempt.reviews || [],
        };
        const finalScore = Number(gradedAttempt.score ?? 0);
        const ptsAwarded = Number(json.pointsAwarded ?? gradedAttempt.pointsEarned ?? 0);

        try {
          localStorage.setItem(`arixon_attempt_${attempt.id}`, JSON.stringify(gradedAttempt));
          if (gradedAttempt.examId) {
            localStorage.setItem(
              `arixon_completed_${uid}_${gradedAttempt.examId}`,
              JSON.stringify({
                attemptId: attempt.id,
                examId: gradedAttempt.examId,
                userId: uid,
                score: finalScore,
                status: 'completed',
                submittedAt: gradedAttempt.submittedAt || new Date().toISOString(),
              })
            );
          }
        } catch {}

        const totalQ = Number(gradedAttempt.questionCount || gradedAttempt.reviews?.length || 0);
        const correctQ = Number(gradedAttempt.correctCount ?? gradedAttempt.correctAnswers ?? 0);
        const titleLabel = gradedAttempt.examTitle || attempt.examTitle || 'الامتحان';
        const notif: SyncSuccessNotification = {
          attemptId: attempt.id,
          examId: gradedAttempt.examId || attempt.examId,
          examTitle: titleLabel,
          score: finalScore,
          pointsAwarded: ptsAwarded,
          message: `تمت مزامنة «${titleLabel}»: النتيجة النهائية ${finalScore}% (${correctQ}${totalQ ? `/${totalQ}` : ''} صحيحة)${ptsAwarded > 0 ? ` • +${ptsAwarded} نقطة` : ''}`,
          syncedAt: Date.now(),
          attempt: gradedAttempt,
        };
        if (
          !options?.silent &&
          json.code !== 'ALREADY_SUBMITTED' &&
          attempt.status !== 'submitted' &&
          !dismissedAttemptsRef.current.has(attempt.id)
        ) {
          setLastSyncNotification(notif);
        }

        await refreshPendingQueue();
        try {
          await refreshProfile();
        } catch {}

        if (typeof window !== 'undefined') {
          window.dispatchEvent(
            new CustomEvent('arixon:offline-sync-complete', {
              detail: notif,
            })
          );
        }

        return gradedAttempt;
      } catch (err: any) {
        const msg =
          err?.name === 'AbortError'
            ? 'انتهت مهلة الاتصال بالخادم (20 ثانية). يرجى المحاولة مرة أخرى.'
            : err?.message || 'تعذر مزامنة النتيجة مع الخادم.';
        setLastSyncError(msg);
        throw new Error(msg);
      } finally {
        syncingRef.current = false;
        setIsSyncing(false);
      }
    },
    [refreshPendingQueue, refreshProfile]
  );

  const syncNow = useCallback(
    async (forceAll = false) => {
      const uid = uidRef.current;
      if (!uid || syncingRef.current) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;

      setLastSyncError(null);
      let queue = await getPendingSubmissionsForUser(uid);

      // Also discover Firestore submitted_pending attempts not yet in IndexedDB queue
      if (forceAll || queue.length === 0) {
        try {
          const pendingSnap = await getDocs(
            query(
              collection(db, 'attempts'),
              where('userId', '==', uid),
              where('status', '==', 'submitted_pending')
            )
          );
          for (const d of pendingSnap.docs) {
            if (!queue.some((qItem) => qItem.id === d.id)) {
              const att = { ...(d.data() as ExamAttempt), id: d.id };
              const subAns = await getSavedAnswersForAttempt(d.id).catch(() => ({}));
              const mergedAns = { ...subAns, ...extractAnswersMapFromAttempt(att) };
              const answersMapOpt: Record<string, string> = {};
              Object.entries(mergedAns).forEach(([qId, idx]) => {
                if (typeof idx === 'number' && idx >= 0) {
                  answersMapOpt[qId] = `opt_${idx}`;
                }
              });
              const startedAt = att.startedAt || att.submittedAt || new Date().toISOString();
              const endedAt = att.submittedAt || new Date().toISOString();
              const dur =
                (att as any).durationUsed ||
                att.durationSeconds ||
                Math.max(1, Math.round((new Date(endedAt).getTime() - new Date(startedAt).getTime()) / 1000)) ||
                60;
              await upsertPendingSubmission({
                id: d.id,
                uid,
                examId: att.examId || '',
                examTitle: att.examTitle || '',
                examVersion: Number(att.examVersion || 1),
                startedAt,
                endedAt,
                durationSeconds: dur,
                answersMap: answersMapOpt,
                provisionalAttempt: att,
                clientAttemptData: { ...att, answers: mergedAns, durationUsed: dur, durationSeconds: dur },
                createdAt: endedAt,
                retryCount: 0,
                nextRetryAt: 0,
              });
            }
          }
          queue = await getPendingSubmissionsForUser(uid);
        } catch {}
      }

      if (queue.length === 0) {
        setPendingSubmissions([]);
        return;
      }

      const now = Date.now();
      const dueItems = forceAll
        ? queue
        : queue.filter((item) => !item.nextRetryAt || item.nextRetryAt <= now);

      if (dueItems.length === 0) {
        setPendingSubmissions(queue);
        return;
      }

      syncingRef.current = true;
      setIsSyncing(true);

      let anySynced = false;
      let latestNotif: SyncSuccessNotification | null = null;
      let nextEarliestRetry = 0;

      try {
        let idToken = '';
        if (auth.currentUser) {
          idToken = await auth.currentUser.getIdToken();
        }

        if (!idToken) {
          return;
        }

        // Sequential FIFO processing
        for (const item of dueItems) {
          if (typeof navigator !== 'undefined' && !navigator.onLine) {
            break;
          }

          try {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 20000);

            const res = await fetch('/api/exams/grade', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${idToken}`,
              },
              body: JSON.stringify({
                attemptId: item.id,
                source: 'offline',
                examVersion: item.examVersion,
                startedAt: item.startedAt,
                endedAt: item.endedAt,
                durationSeconds: item.durationSeconds,
                answers: item.answersMap,
                clientAttemptData: item.clientAttemptData,
              }),
              signal: controller.signal,
            });
            clearTimeout(timer);

            const json = await res.json().catch(() => ({}));

            if (res.ok && (json.ok || json.success)) {
              await syncClientSideFallbackIfNeeded(uid, json);
              await deletePendingSubmission(item.id);
              anySynced = true;

              const gradedAttempt = json.attempt || {};
              const finalScore = Number(gradedAttempt.score ?? 0);
              const ptsAwarded = Number(json.pointsAwarded ?? 0);

              try {
                localStorage.setItem(
                  `arixon_attempt_${item.id}`,
                  JSON.stringify({ ...gradedAttempt, reviews: json.reviews || gradedAttempt.reviews || [] })
                );
                localStorage.setItem(
                  `arixon_completed_${uid}_${item.examId}`,
                  JSON.stringify({
                    attemptId: item.id,
                    examId: item.examId,
                    userId: uid,
                    score: finalScore,
                    status: 'completed',
                    submittedAt: gradedAttempt.submittedAt || new Date().toISOString(),
                  })
                );
              } catch {}

              if (json.code !== 'ALREADY_SUBMITTED') {
                const totalQ = Number(gradedAttempt.questionCount || json.reviews?.length || 0);
                const correctQ = Number(gradedAttempt.correctCount ?? gradedAttempt.correctAnswers ?? 0);
                const titleLabel = item.examTitle || gradedAttempt.examTitle || 'الامتحان';
                latestNotif = {
                  attemptId: item.id,
                  examId: item.examId,
                  examTitle: titleLabel,
                  score: finalScore,
                  pointsAwarded: ptsAwarded,
                  message: `تمت مزامنة «${titleLabel}»: النتيجة النهائية ${finalScore}% (${correctQ}${totalQ ? `/${totalQ}` : ''} صحيحة)${ptsAwarded > 0 ? ` • +${ptsAwarded} نقطة` : ''}`,
                  syncedAt: Date.now(),
                  attempt: {
                    ...gradedAttempt,
                    id: item.id,
                    status: 'submitted',
                    isProvisional: false,
                    reviews: json.reviews || gradedAttempt.reviews || [],
                  },
                };
              }
            } else {
              // Network/5xx or temporary error -> preserve queue with exponential backoff
              const nextRetry = item.retryCount + 1;
              const backoffDelay = BACKOFF_MS[Math.min(item.retryCount, BACKOFF_MS.length - 1)];
              const nextRetryAt = Date.now() + backoffDelay;
              if (!nextEarliestRetry || nextRetryAt < nextEarliestRetry) {
                nextEarliestRetry = nextRetryAt;
              }
              await upsertPendingSubmission({
                ...item,
                retryCount: nextRetry,
                nextRetryAt,
                lastError: json?.message || `HTTP ${res.status}`,
              });
            }
          } catch (err: any) {
            const nextRetry = item.retryCount + 1;
            const backoffDelay = BACKOFF_MS[Math.min(item.retryCount, BACKOFF_MS.length - 1)];
            const nextRetryAt = Date.now() + backoffDelay;
            if (!nextEarliestRetry || nextRetryAt < nextEarliestRetry) {
              nextEarliestRetry = nextRetryAt;
            }
            const errMsg = err?.message || 'تعذر الاتصال بالخادم';
            setLastSyncError(errMsg);
            await upsertPendingSubmission({
              ...item,
              retryCount: nextRetry,
              nextRetryAt,
              lastError: errMsg,
            });
          }
        }
      } finally {
        syncingRef.current = false;
        setIsSyncing(false);
        await refreshPendingQueue();

        if (anySynced) {
          if (latestNotif && !dismissedAttemptsRef.current.has(latestNotif.attemptId)) {
            setLastSyncNotification(latestNotif);
          }
          try {
            await refreshProfile();
          } catch {}
          if (typeof window !== 'undefined') {
            window.dispatchEvent(
              new CustomEvent('arixon:offline-sync-complete', {
                detail: latestNotif,
              })
            );
          }
        }

        if (nextEarliestRetry > Date.now() && typeof navigator !== 'undefined' && navigator.onLine) {
          if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
          retryTimerRef.current = setTimeout(() => {
            void syncNow(false);
          }, Math.max(1500, nextEarliestRetry - Date.now()));
        }
      }
    },
    [refreshPendingQueue, refreshProfile]
  );

  // Sync triggers: online, visibilitychange, startup, and SW sync message
  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      void syncNow(true);
    };
    const handleOffline = () => {
      setIsOnline(false);
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        void syncNow(false);
      }
    };
    const handleSwMessage = (event: MessageEvent) => {
      if (event.data?.type === 'ARIXON_TRIGGER_SYNC') {
        void syncNow(true);
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    document.addEventListener('visibilitychange', handleVisibility);
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', handleSwMessage);
    }

    if (user?.uid && navigator.onLine) {
      void syncNow(true);
    }

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      document.removeEventListener('visibilitychange', handleVisibility);
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', handleSwMessage);
      }
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
      }
    };
  }, [user?.uid, syncNow]);

  return (
    <OfflineContext.Provider
      value={{
        isOnline,
        pendingSubmissions,
        isSyncing,
        lastSyncNotification,
        lastSyncError,
        dismissSyncNotification,
        clearSyncError,
        refreshPendingQueue,
        syncNow,
        syncAttemptNow,
      }}
    >
      {children}
    </OfflineContext.Provider>
  );
};

export function useOffline(): OfflineContextType {
  const ctx = useContext(OfflineContext);
  if (!ctx) {
    throw new Error('useOffline must be used within an OfflineProvider');
  }
  return ctx;
}
