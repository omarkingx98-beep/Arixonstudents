import React, { useState, useEffect, useRef, useMemo } from 'react';
import type { Exam, Question, ExamAttempt } from '../types';
import { 
  saveQuestionAnswer, 
  getSavedAnswersForAttempt, 
  submitExamAttempt,
  updateAttemptLastQuestionIndex,
  flushAttemptState
} from '../lib/examService';
import {
  extractOfflineAnswersRecord,
  flushOfflineAttemptState,
  saveOfflineAnswer,
  submitOfflineAttemptProvisional,
  updateOfflineLastQuestionIndex,
} from '../lib/offlineExamService';
import { getActiveOfflineAttemptById } from '../lib/offlineDb';
import { 
  Clock, 
  ChevronRight, 
  ChevronLeft, 
  CheckCircle2, 
  HelpCircle, 
  Send, 
  Loader2, 
  Grid, 
  X,
  AlertTriangle,
  Lightbulb
} from 'lucide-react';
import { useAdmin } from '../context/AdminContext';
import { useActiveExam } from '../context/ActiveExamContext';
import { useOffline } from '../context/OfflineContext';

interface ExamActiveViewProps {
  exam: Exam;
  attempt: ExamAttempt;
  questions: Question[];
  userId: string;
  onFinishExam: (submittedAttempt: ExamAttempt) => void;
  onCancelExit?: () => void;
  onExitToList?: () => void;
}

export const ExamActiveView: React.FC<ExamActiveViewProps> = ({
  exam,
  attempt,
  questions,
  userId,
  onFinishExam,
  onExitToList,
}) => {
  const [currentIndex, setCurrentIndex] = useState<number>(() => {
    let initial = typeof attempt.lastQuestionIndex === 'number' ? attempt.lastQuestionIndex : 0;
    try {
      const cached = localStorage.getItem(`arixon_attempt_last_q_${attempt.id}`);
      if (cached !== null) {
        const parsed = parseInt(cached, 10);
        if (!isNaN(parsed) && parsed >= 0) {
          initial = parsed;
        }
      }
    } catch {}
    const maxIdx = Math.max(0, questions.length - 1);
    return Math.min(Math.max(0, initial), maxIdx);
  });
  const [answers, setAnswers] = useState<Record<string, number | null>>({});
  const [savingStatus, setSavingStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [showSubmitModal, setShowSubmitModal] = useState<boolean>(false);
  const [showPaletteModal, setShowPaletteModal] = useState<boolean>(false);
  const [showHint, setShowHint] = useState<boolean>(false);
  const [secondsRemaining, setSecondsRemaining] = useState<number>(() => {
    const end = new Date(attempt.expectedEndAt).getTime();
    const remaining = Math.max(0, Math.floor((end - Date.now()) / 1000));
    return remaining;
  });

  const { isAdmin } = useAdmin();
  const { registerActiveExam, unregisterActiveExam, closeLeaveModal } = useActiveExam();
  const { refreshPendingQueue } = useOffline();
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitDiagnostic, setSubmitDiagnostic] = useState<{ code: string; step: string; line?: string } | null>(null);

  const isOfflineAttempt = attempt.id.startsWith('offline_');
  const mountPerfRef = useRef<number>(typeof performance !== 'undefined' ? performance.now() : Date.now());
  const baseAccumulatedMsRef = useRef<number>(0);
  const totalAllowedSecondsRef = useRef<number>(Math.max(60, (exam.durationMinutes || 15) * 60));

  const getCurrentElapsedMs = () => {
    const nowPerf = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return baseAccumulatedMsRef.current + Math.max(0, nowPerf - mountPerfRef.current);
  };

  const currentQuestion = questions[currentIndex] || questions[0];
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const hasAutoSubmitted = useRef<boolean>(false);
  const hasSubmittedRef = useRef<boolean>(false);
  const isSubmittingRef = useRef<boolean>(false);
  const answersRef = useRef<Record<string, number | null>>(answers);
  const currentIndexRef = useRef<number>(currentIndex);
  const onFinishExamRef = useRef(onFinishExam);
  const onExitToListRef = useRef(onExitToList);

  answersRef.current = answers;
  currentIndexRef.current = currentIndex;
  isSubmittingRef.current = isSubmitting;
  onFinishExamRef.current = onFinishExam;
  onExitToListRef.current = onExitToList;

  // Reset hint view when moving to another question
  useEffect(() => {
    setShowHint(false);
  }, [currentIndex]);

  // Persist currentIndex locally & debounced so resuming lands on exact question
  useEffect(() => {
    if (hasSubmittedRef.current) return;
    try {
      localStorage.setItem(`arixon_attempt_last_q_${attempt.id}`, String(currentIndex));
    } catch {}
    const debounce = setTimeout(() => {
      if (!hasSubmittedRef.current) {
        if (isOfflineAttempt) {
          updateOfflineLastQuestionIndex(userId, attempt.id, currentIndex).catch(() => {});
        } else {
          updateAttemptLastQuestionIndex(attempt.id, currentIndex).catch(() => {});
        }
      }
    }, 350);
    return () => clearTimeout(debounce);
  }, [attempt.id, currentIndex, isOfflineAttempt, userId]);

  // Load existing saved answers (and monotonic offline clock anchor if offline attempt) on mount
  useEffect(() => {
    let isMounted = true;
    async function loadAnswers() {
      try {
        if (isOfflineAttempt) {
          const active = await getActiveOfflineAttemptById(userId, attempt.id);
          if (active && isMounted) {
            const reloadGapMs = Math.max(0, Date.now() - (active.lastWallCheckpointAt || Date.now()));
            baseAccumulatedMsRef.current = (active.accumulatedActiveMs || 0) + reloadGapMs;
            totalAllowedSecondsRef.current = active.durationSecondsTotal || totalAllowedSecondsRef.current;
            mountPerfRef.current = typeof performance !== 'undefined' ? performance.now() : Date.now();

            const savedOff = extractOfflineAnswersRecord(active);
            setAnswers((prev) => {
              const merged = { ...savedOff, ...prev };
              answersRef.current = merged;
              return merged;
            });
          }
          return;
        }

        const saved = await getSavedAnswersForAttempt(attempt.id);
        if (isMounted) {
          setAnswers((prev) => {
            const merged = { ...saved, ...prev };
            answersRef.current = merged;
            return merged;
          });
        }
      } catch (err) {
        console.warn('Could not load saved answers on mount:', err);
      }
    }
    loadAnswers();
    return () => {
      isMounted = false;
    };
  }, [attempt.id, isOfflineAttempt, userId]);

  // Submission handler (always reads latest answersRef.current so timer auto-submit never submits {})
  const handleFinalSubmit = async (isAutoExpire = false) => {
    if (isSubmittingRef.current || hasSubmittedRef.current) return;
    setSubmitError(null);
    setSubmitDiagnostic(null);
    isSubmittingRef.current = true;
    setIsSubmitting(true);
    setShowSubmitModal(false);
    if (isAutoExpire) {
      closeLeaveModal();
    }

    try {
      const latestAnswers = { ...answersRef.current };
      let submitted: ExamAttempt;
      if (isOfflineAttempt) {
        const elapsedSec = Math.max(1, Math.round(getCurrentElapsedMs() / 1000));
        submitted = await submitOfflineAttemptProvisional(attempt.id, userId, latestAnswers, elapsedSec);
        await refreshPendingQueue();
      } else {
        submitted = await submitExamAttempt(attempt.id, userId, latestAnswers);
      }
      hasSubmittedRef.current = true;
      unregisterActiveExam(attempt.id);
      onFinishExamRef.current(submitted);
    } catch (err: any) {
      console.error('Error submitting exam:', err);
      isSubmittingRef.current = false;
      setIsSubmitting(false);
      if (isAutoExpire) {
        hasAutoSubmitted.current = false;
      }
      setSubmitError(err?.message || 'تعذّر التسليم، حاول مرة ثانية.');
      setSubmitDiagnostic({
        code: err?.code || 'UNKNOWN',
        step: err?.step || 'UNKNOWN',
        line: err?.line || err?.stack?.split('\n')?.[1]?.trim() || undefined,
      });
    }
  };

  const handleFinalSubmitRef = useRef(handleFinalSubmit);
  handleFinalSubmitRef.current = handleFinalSubmit;

  // Register active exam session in central ActiveExamContext
  useEffect(() => {
    if (attempt.status !== 'in_progress') return;
    registerActiveExam(
      {
        attemptId: attempt.id,
        examId: exam.id,
        examTitle: exam.title,
        expectedEndAt: attempt.expectedEndAt,
        flushAndSaveBeforeExit: () =>
          isOfflineAttempt
            ? flushOfflineAttemptState(userId, attempt.id, answersRef.current, currentIndexRef.current, getCurrentElapsedMs())
            : flushAttemptState(attempt.id, answersRef.current, currentIndexRef.current),
        submitNow: (isAutoExpire = false) =>
          handleFinalSubmitRef.current(isAutoExpire),
      },
      () => onExitToListRef.current?.()
    );
    return () => {
      unregisterActiveExam(attempt.id);
    };
  }, [attempt.id, attempt.status, attempt.expectedEndAt, exam.id, exam.title, isOfflineAttempt, userId, registerActiveExam, unregisterActiveExam]);

  // Countdown timer: monotonic performance.now() for offline attempts (immune to clock rewind), expectedEndAt for online attempts
  useEffect(() => {
    const updateCountdown = () => {
      let remaining: number;
      if (isOfflineAttempt) {
        const elapsedSec = Math.floor(getCurrentElapsedMs() / 1000);
        remaining = Math.max(0, totalAllowedSecondsRef.current - elapsedSec);
      } else {
        const end = new Date(attempt.expectedEndAt).getTime();
        remaining = Math.max(0, Math.floor((end - Date.now()) / 1000));
      }
      setSecondsRemaining(remaining);

      if (remaining <= 0 && !hasAutoSubmitted.current && !isSubmittingRef.current && !hasSubmittedRef.current) {
        hasAutoSubmitted.current = true;
        handleFinalSubmitRef.current(true);
      }
    };

    updateCountdown();
    timerRef.current = setInterval(updateCountdown, 1000);

    const flushFn = () =>
      isOfflineAttempt
        ? flushOfflineAttemptState(userId, attempt.id, answersRef.current, currentIndexRef.current, getCurrentElapsedMs())
        : flushAttemptState(attempt.id, answersRef.current, currentIndexRef.current);

    const handleVisibilityOrPageHide = () => {
      if (document.visibilityState === 'hidden') {
        flushFn().catch(() => {});
      } else if (document.visibilityState === 'visible') {
        updateCountdown();
      }
    };

    const handlePageHide = () => {
      flushFn().catch(() => {});
    };

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (attempt.status === 'in_progress' && !isSubmittingRef.current && !hasSubmittedRef.current) {
        flushFn().catch(() => {});
        e.preventDefault();
        e.returnValue = '';
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityOrPageHide);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      document.removeEventListener('visibilitychange', handleVisibilityOrPageHide);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [attempt.id, attempt.status, attempt.expectedEndAt, isOfflineAttempt, userId]);

  // Handle student selecting an option
  const handleSelectOption = async (optionIndex: number) => {
    if (!currentQuestion || isSubmittingRef.current || hasSubmittedRef.current) return;

    // Optimistic local state update
    const newAnswers = {
      ...answersRef.current,
      [currentQuestion.id]: optionIndex,
    };
    answersRef.current = newAnswers;
    setAnswers(newAnswers);
    setSavingStatus('saving');

    try {
      if (isOfflineAttempt) {
        await saveOfflineAnswer(userId, attempt.id, currentQuestion.id, optionIndex, getCurrentElapsedMs());
      } else {
        await saveQuestionAnswer(attempt.id, currentQuestion.id, optionIndex);
      }
      setSavingStatus('saved');
    } catch (err) {
      console.error('Failed to save answer:', err);
      setSavingStatus('error');
    }
  };

  // Stats calculation
  const totalCount = questions.length;
  const answeredCount = useMemo(() => {
    return questions.filter(q => answers[q.id] !== undefined && answers[q.id] !== null).length;
  }, [questions, answers]);
  const unansweredCount = totalCount - answeredCount;

  // Format timer MM:SS
  const formatTimer = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  const isTimeCritical = secondsRemaining <= 60;
  const isTimeWarning = secondsRemaining <= 180 && !isTimeCritical;

  const currentSelectedOption = currentQuestion ? answers[currentQuestion.id] : null;

  const optionLetters = ['أ', 'ب', 'ج', 'د'];

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col justify-between pb-24 md:pb-8">
      {/* Sticky Top Header */}
      <header className="sticky top-0 z-30 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 shadow-sm">
        <div className="max-w-4xl mx-auto px-4 py-3 flex items-center justify-between gap-3">
          {/* Exam & Question Title */}
          <div className="flex items-center gap-3 min-w-0">
            <button
              id="open-question-palette-btn"
              onClick={() => setShowPaletteModal(true)}
              className="p-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 transition-colors flex items-center gap-1 text-xs font-semibold cursor-pointer"
              title="قائمة الأسئلة"
            >
              <Grid className="w-4 h-4" />
              <span className="hidden sm:inline">الأسئلة</span>
            </button>

            <div className="min-w-0">
              <div className="text-xs text-slate-400 dark:text-slate-500 truncate">
                {exam.title}
              </div>
              <div className="text-sm sm:text-base font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <span>السؤال {currentIndex + 1}</span>
                <span className="text-xs text-slate-400 font-normal">من {totalCount}</span>
              </div>
            </div>
          </div>

          {/* Real-time Timer & Status */}
          <div className="flex items-center gap-2 sm:gap-3">
            {/* Auto-saving status indicator */}
            <div className="hidden sm:flex items-center text-[11px] text-slate-400">
              {savingStatus === 'saving' && (
                <span className="flex items-center gap-1 text-blue-500">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  جاري الحفظ...
                </span>
              )}
              {savingStatus === 'saved' && (
                <span className="flex items-center gap-1 text-emerald-500">
                  <CheckCircle2 className="w-3 h-3" />
                  تم الحفظ
                </span>
              )}
            </div>

            {/* Timer Badge */}
            <div 
              id="exam-active-timer"
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-mono text-sm sm:text-base font-bold transition-all ${
                isTimeCritical
                  ? 'bg-red-500 text-white animate-pulse shadow-md shadow-red-500/30'
                  : isTimeWarning
                  ? 'bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-800'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700'
              }`}
            >
              <Clock className={`w-4 h-4 ${isTimeCritical ? 'animate-spin' : ''}`} />
              <span dir="ltr">{formatTimer(secondsRemaining)}</span>
            </div>

            {/* Quick Finish Button */}
            <button
              id="top-submit-exam-btn"
              onClick={() => setShowSubmitModal(true)}
              className="px-3 py-1.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-bold text-xs hover:bg-slate-800 dark:hover:bg-slate-100 transition-all cursor-pointer shadow-sm"
            >
              تسليم
            </button>
          </div>
        </div>

        {/* Progress Bar */}
        <div className="w-full bg-slate-100 dark:bg-slate-800 h-1.5 overflow-hidden">
          <div 
            className="bg-blue-600 h-full transition-all duration-300 ease-out"
            style={{ width: `${((currentIndex + 1) / totalCount) * 100}%` }}
          />
        </div>
      </header>

      {/* Main Question Body */}
      <main className="max-w-3xl w-full mx-auto px-4 py-6 sm:py-8 flex-1 flex flex-col justify-between">
        {currentQuestion ? (
          <div className="space-y-6">
            {/* Question Header Meta */}
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="px-3 py-1 rounded-full bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 font-bold text-xs">
                  السؤال {currentIndex + 1}
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {currentQuestion.points} نقاط
                </span>
              </div>

              {currentQuestion.source && (
                <span className="text-[11px] text-slate-400 truncate max-w-[200px]">
                  {currentQuestion.source}
                </span>
              )}
            </div>

            {/* Question Text Box */}
            <div className="p-5 sm:p-7 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-3">
              <h2 className="text-base sm:text-xl font-bold text-slate-900 dark:text-white leading-relaxed">
                {currentQuestion.questionText}
              </h2>

              {/* Educational Hint Toggle */}
              {currentQuestion.hint && (
                <div className="pt-2 border-t border-slate-100 dark:border-slate-800/80">
                  {!showHint ? (
                    <button
                      type="button"
                      onClick={() => setShowHint(true)}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-600 dark:text-amber-400 hover:text-amber-700 dark:hover:text-amber-300 transition-colors py-1 cursor-pointer"
                    >
                      <Lightbulb className="w-3.5 h-3.5 text-amber-500" />
                      <span>عرض تلميح سؤال {exam.subjectNameAr || 'الاختبار'}</span>
                    </button>
                  ) : (
                    <div className="p-3.5 rounded-2xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/60 dark:border-amber-900/50 space-y-1">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-1.5 text-xs font-bold text-amber-900 dark:text-amber-300">
                          <Lightbulb className="w-4 h-4 text-amber-500" />
                          <span>تلميح وإرشاد تعليمي:</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setShowHint(false)}
                          className="text-[11px] text-amber-700/80 dark:text-amber-400/80 hover:text-amber-900 dark:hover:text-amber-200 cursor-pointer"
                        >
                          إخفاء التلميح
                        </button>
                      </div>
                      <p className="text-xs text-amber-950 dark:text-amber-100 leading-relaxed pr-5">
                        {currentQuestion.hint}
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Multiple Choice Options */}
            <div className="space-y-3">
              {currentQuestion.options.map((option, idx) => {
                const isSelected = currentSelectedOption === idx;
                const letter = optionLetters[idx] || (idx + 1).toString();

                return (
                  <button
                    key={idx}
                    id={`question-option-${idx}`}
                    onClick={() => handleSelectOption(idx)}
                    className={`w-full p-4 sm:p-5 rounded-2xl border text-right transition-all flex items-center justify-between gap-4 cursor-pointer ${
                      isSelected
                        ? 'bg-blue-50/80 dark:bg-blue-950/40 border-blue-600 dark:border-blue-500 shadow-sm shadow-blue-500/10 ring-2 ring-blue-500/20'
                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 hover:bg-slate-50/60 dark:hover:bg-slate-850'
                    }`}
                  >
                    <div className="flex items-center gap-3.5 flex-1 min-w-0">
                      {/* Option Letter Circle */}
                      <span className={`w-8 h-8 rounded-xl font-arabic-badge font-bold text-sm flex items-center justify-center flex-shrink-0 transition-colors ${
                        isSelected
                          ? 'bg-blue-600 text-white'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                      }`}>
                        {letter}
                      </span>

                      {/* Option Text */}
                      <span className={`text-sm sm:text-base font-medium leading-relaxed ${
                        isSelected 
                          ? 'text-blue-950 dark:text-blue-100 font-semibold' 
                          : 'text-slate-800 dark:text-slate-200'
                      }`}>
                        {option}
                      </span>
                    </div>

                    {/* Radio Checkmark */}
                    <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center flex-shrink-0 transition-colors ${
                      isSelected
                        ? 'border-blue-600 bg-blue-600 text-white'
                        : 'border-slate-300 dark:border-slate-700'
                    }`}>
                      {isSelected && <div className="w-2 h-2 rounded-full bg-white" />}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="text-center py-12">
            <Loader2 className="w-8 h-8 animate-spin mx-auto text-blue-600 mb-3" />
            <p className="text-sm text-slate-500">جاري تحميل السؤال...</p>
          </div>
        )}

        {/* Bottom Navigation Buttons */}
        <div className="mt-8 pt-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          {/* Previous Button */}
          <button
            id="prev-question-btn"
            onClick={() => setCurrentIndex((prev) => Math.max(0, prev - 1))}
            disabled={currentIndex === 0 || isSubmitting}
            className={`px-5 py-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 font-bold text-xs sm:text-sm flex items-center gap-1.5 transition-all ${
              currentIndex === 0
                ? 'opacity-40 cursor-not-allowed text-slate-400'
                : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer active:scale-95'
            }`}
          >
            <ChevronRight className="w-4 h-4" />
            <span>السابق</span>
          </button>

          {/* Next / Submit Button */}
          {currentIndex < totalCount - 1 ? (
            <button
              id="next-question-btn"
              onClick={() => setCurrentIndex((prev) => Math.min(totalCount - 1, prev + 1))}
              disabled={isSubmitting}
              className="px-6 py-3 rounded-xl bg-blue-600 hover:bg-blue-700 active:scale-95 text-white font-bold text-xs sm:text-sm flex items-center gap-1.5 shadow-md shadow-blue-500/20 transition-all cursor-pointer"
            >
              <span>التالي</span>
              <ChevronLeft className="w-4 h-4" />
            </button>
          ) : (
            <button
              id="submit-exam-final-btn"
              onClick={() => setShowSubmitModal(true)}
              disabled={isSubmitting}
              className="px-6 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white font-bold text-xs sm:text-sm flex items-center gap-2 shadow-md shadow-emerald-500/20 transition-all cursor-pointer"
            >
              <Send className="w-4 h-4" />
              <span>إنهاء وتسليم الامتحان</span>
            </button>
          )}
        </div>
      </main>

      {/* Question Palette Drawer Modal */}
      {showPaletteModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/70 animate-fadeIn">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <h3 className="font-bold text-slate-900 dark:text-white text-base">
                فهرس أسئلة الامتحان
              </h3>
              <button
                onClick={() => setShowPaletteModal(false)}
                className="w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-600 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-4 text-xs text-slate-500 dark:text-slate-400">
              <div className="flex items-center gap-1.5">
                <div className="w-3 h-3 rounded-full bg-blue-600" />
                <span>تمت الإجابة ({answeredCount})</span>
              </div>
              <div className="flex items-center gap-1.5">
                <div className="w-3 h-3 rounded-full bg-slate-200 dark:bg-slate-700" />
                <span>غير مجاب ({unansweredCount})</span>
              </div>
            </div>

            {/* Questions Grid 1..20 */}
            <div className="grid grid-cols-5 gap-2.5 max-h-60 overflow-y-auto p-1">
              {questions.map((q, idx) => {
                const isAnswered = answers[q.id] !== undefined && answers[q.id] !== null;
                const isCurrent = idx === currentIndex;

                return (
                  <button
                    key={q.id}
                    onClick={() => {
                      setCurrentIndex(idx);
                      setShowPaletteModal(false);
                    }}
                    className={`h-11 rounded-xl font-bold text-sm flex items-center justify-center transition-all cursor-pointer ${
                      isCurrent
                        ? 'ring-2 ring-blue-500 ring-offset-2 dark:ring-offset-slate-900'
                        : ''
                    } ${
                      isAnswered
                        ? 'bg-blue-600 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700'
                    }`}
                  >
                    {idx + 1}
                  </button>
                );
              })}
            </div>

            <button
              onClick={() => setShowPaletteModal(false)}
              className="w-full py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-semibold text-xs transition-colors"
            >
              إغلاق الفهرس
            </button>
          </div>
        </div>
      )}

      {/* Confirmation Submission Dialog */}
      {showSubmitModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/80 animate-fadeIn">
          <div 
            id="confirm-submit-dialog"
            className="w-full max-w-md bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-6 sm:p-7 shadow-2xl space-y-5"
          >
            <div className="w-12 h-12 mx-auto rounded-2xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-900/50 flex items-center justify-center text-amber-600 dark:text-amber-400">
              {unansweredCount > 0 ? (
                <AlertTriangle className="w-6 h-6" />
              ) : (
                <CheckCircle2 className="w-6 h-6 text-emerald-500" />
              )}
            </div>

            <div className="text-center space-y-2">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                هل تريد تسليم الامتحان؟
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                {unansweredCount > 0
                  ? `لديك ${unansweredCount} أسئلة بلا إجابة`
                  : 'لقد أجبت على جميع الأسئلة. هل تريد تسليم الامتحان الآن؟'}
              </p>
            </div>

            {/* Breakdown summary */}
            <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800 text-xs flex items-center justify-around">
              <div>
                <span className="text-slate-400">المجابة: </span>
                <span className="font-bold text-emerald-600 dark:text-emerald-400">{answeredCount}</span>
              </div>
              <div className="w-px h-4 bg-slate-200 dark:bg-slate-700" />
              <div>
                <span className="text-slate-400">غير المجابة: </span>
                <span className="font-bold text-amber-600 dark:text-amber-400">{unansweredCount}</span>
              </div>
            </div>

            <div className="flex items-center gap-3 pt-2">
              <button
                id="confirm-submit-button"
                onClick={() => handleFinalSubmit(false)}
                disabled={isSubmitting}
                className="flex-1 py-3 rounded-xl bg-blue-600 hover:bg-blue-700 active:scale-95 text-white font-bold text-sm transition-all cursor-pointer disabled:opacity-60 flex items-center justify-center gap-2"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>جاري رصد الدرجات...</span>
                  </>
                ) : (
                  <span>تسليم</span>
                )}
              </button>

              <button
                id="cancel-submit-button"
                onClick={() => setShowSubmitModal(false)}
                disabled={isSubmitting}
                className="py-3 px-5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold text-sm transition-colors cursor-pointer"
              >
                العودة للأسئلة
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Submitting Overlay */}
      {isSubmitting && !showSubmitModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/85">
          <div className="p-8 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center shadow-2xl space-y-4 max-w-sm mx-4">
            <Loader2 className="w-10 h-10 animate-spin text-blue-600 mx-auto" />
            <h3 className="font-bold text-lg text-slate-900 dark:text-white">
              جاري تسليم الامتحان...
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              يتم الآن تدقيق الإجابات وحساب النقاط وتحديث إحصائياتك في قاعدة البيانات.
            </p>
          </div>
        </div>
      )}

      {/* Submission Failure Modal with Retry */}
      {submitError && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/80 animate-fadeIn">
          <div 
            id="submit-error-dialog"
            className="w-full max-w-md bg-white dark:bg-slate-900 rounded-3xl border border-red-200 dark:border-red-900/60 p-6 sm:p-7 shadow-2xl space-y-5 text-center"
          >
            <div className="w-14 h-14 mx-auto rounded-2xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/50 flex items-center justify-center text-red-600 dark:text-red-400">
              <AlertTriangle className="w-7 h-7" />
            </div>

            <div className="space-y-2">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                تعذّر التسليم، حاول مرة ثانية
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                {submitError}. تم الاحتفاظ بجميع إجاباتك كاملة دون فقدان أي سؤال.
              </p>

              {isAdmin && submitDiagnostic && (
                <div className="p-3 rounded-2xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] font-mono text-slate-700 dark:text-slate-300 text-left dir-ltr select-all space-y-1">
                  <div className="text-[10px] uppercase font-bold tracking-wider text-red-600 dark:text-red-400">
                    Admin Diagnostic View
                  </div>
                  <div>
                    Failed Step: <span className="font-bold text-slate-900 dark:text-white bg-red-100 dark:bg-red-950/60 px-1 py-0.5 rounded">{submitDiagnostic.step}</span>
                  </div>
                  <div>
                    Error Code: <span className="font-bold text-amber-600 dark:text-amber-400 bg-amber-100 dark:bg-amber-950/60 px-1 py-0.5 rounded">{submitDiagnostic.code}</span>
                  </div>
                  {submitDiagnostic.line && (
                    <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                      Code Line: {submitDiagnostic.line}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center gap-3 pt-2">
              <button
                id="retry-submit-btn"
                onClick={() => handleFinalSubmit(false)}
                className="flex-1 py-3 rounded-xl bg-blue-600 hover:bg-blue-700 active:scale-95 text-white font-bold text-sm transition-all cursor-pointer flex items-center justify-center gap-2 shadow-lg shadow-blue-500/25"
              >
                <span>إعادة المحاولة</span>
              </button>

              <button
                id="dismiss-submit-error-btn"
                onClick={() => setSubmitError(null)}
                className="py-3 px-5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold text-sm transition-colors cursor-pointer"
              >
                العودة للأسئلة
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
