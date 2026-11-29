import React, { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  BookOpen,
  Sparkles,
  CheckCircle2,
  Circle,
  Trash2,
  Plus,
  Eye,
  Lightbulb,
  Loader2,
  Clock,
  AlertCircle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import {
  getMistakeQuestionsAndAnalytics,
  fetchStudyPlanItems,
  addStudyPlanItem,
  toggleStudyPlanItem,
  deleteStudyPlanItem,
  generateSmartWeeklyPlan,
  TAWJIHI_2009_EXAM_DATES,
  type SubjectWeaknessSummary,
} from '../lib/studyPlanService';
import type { MistakeQuestionItem, StudyPlanItem, SubjectId } from '../types';

const OPTION_LETTERS = ['أ', 'ب', 'ج', 'د'];

export const StudyPlanView: React.FC = () => {
  const { profile } = useAuth();
  const { language } = useLanguage();

  const [subTab, setSubTab] = useState<'mistakes' | 'plan' | 'dates'>('mistakes');
  const [mistakes, setMistakes] = useState<MistakeQuestionItem[]>([]);
  const [analytics, setAnalytics] = useState<SubjectWeaknessSummary[]>([]);
  const [planItems, setPlanItems] = useState<StudyPlanItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [subjectFilter, setSubjectFilter] = useState<string>('all');
  const [revealedCards, setRevealedCards] = useState<Record<string, { hint?: boolean; answer?: boolean }>>({});

  // Custom plan item form
  const [isGenerating, setIsGenerating] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newSubjectName, setNewSubjectName] = useState('اللغة العربية');
  const [newDate, setNewDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [newMinutes, setNewMinutes] = useState(40);
  const [isAddingItem, setIsAddingItem] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);

  const formatPlanError = (err: any, fallback: string) => {
    const code = String(err?.code || '').toLowerCase();
    const msg = String(err?.message || '').toLowerCase();
    if (code.includes('permission-denied') || msg.includes('insufficient permissions')) {
      return 'تعذر تنفيذ العملية بسبب صلاحيات قاعدة البيانات (Missing or insufficient permissions). يجب نشر ملف firestore.rules في لوحة Firebase.';
    }
    return err?.message || fallback;
  };

  useEffect(() => {
    if (!profile?.uid) return;
    let mounted = true;
    setIsLoading(true);
    setPlanError(null);
    Promise.all([
      getMistakeQuestionsAndAnalytics(profile.uid),
      fetchStudyPlanItems(profile.uid).catch((err) => {
        if (mounted) {
          setPlanError(formatPlanError(err, 'تعذر تحميل جلسات خطة الدراسة من قاعدة البيانات.'));
        }
        return [] as StudyPlanItem[];
      }),
    ])
      .then(([mRes, pItems]) => {
        if (!mounted) return;
        setMistakes(mRes.mistakes);
        setAnalytics(mRes.subjectAnalytics);
        setPlanItems(pItems);
      })
      .catch((err) => {
        if (mounted) setPlanError(formatPlanError(err, 'تعذر تحميل بيانات خطة الدراسة.'));
      })
      .finally(() => {
        if (mounted) setIsLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [profile?.uid]);

  const subjectList = useMemo(() => {
    const set = new Set<string>();
    mistakes.forEach((m) => set.add(m.examSubject));
    return ['all', ...Array.from(set)];
  }, [mistakes]);

  const filteredMistakes = useMemo(() => {
    if (subjectFilter === 'all') return mistakes;
    return mistakes.filter((m) => m.examSubject === subjectFilter);
  }, [mistakes, subjectFilter]);

  const userBranch = profile?.branch === 'أدبي' ? 'أدبي' : profile?.branch === 'علمي' ? 'علمي' : 'all';

  const relevantScheduleDates = useMemo(() => {
    return TAWJIHI_2009_EXAM_DATES.filter(
      (d) => d.branch === 'مشترك' || userBranch === 'all' || d.branch === userBranch
    );
  }, [userBranch]);

  const handleGeneratePlan = async () => {
    if (!profile?.uid || isGenerating) return;
    try {
      setIsGenerating(true);
      setPlanError(null);
      const created = await generateSmartWeeklyPlan(
        profile.uid,
        profile.branch || 'علمي',
        analytics
      );
      setPlanItems((prev) => [...created, ...prev]);
    } catch (err: any) {
      setPlanError(formatPlanError(err, 'تعذر توليد خطة الأسبوع حالياً.'));
    } finally {
      setIsGenerating(false);
    }
  };

  const handleAddPlanItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile?.uid || !newTitle.trim()) return;
    try {
      setIsAddingItem(true);
      setPlanError(null);
      const item = await addStudyPlanItem(profile.uid, {
        subject: 'other' as SubjectId,
        subjectNameAr: newSubjectName,
        title: newTitle.trim(),
        targetDate: newDate,
        durationMinutes: newMinutes,
        priority: 'medium',
      });
      setPlanItems((prev) => [...prev, item]);
      setNewTitle('');
    } catch (err: any) {
      setPlanError(formatPlanError(err, 'تعذر إضافة جلسة المذاكرة حالياً.'));
    } finally {
      setIsAddingItem(false);
    }
  };

  const handleTogglePlan = async (item: StudyPlanItem) => {
    if (!profile?.uid) return;
    const next = !item.completed;
    setPlanItems((prev) => prev.map((p) => (p.id === item.id ? { ...p, completed: next } : p)));
    try {
      await toggleStudyPlanItem(profile.uid, item.id, next);
    } catch (err: any) {
      setPlanItems((prev) => prev.map((p) => (p.id === item.id ? { ...p, completed: !next } : p)));
      setPlanError(formatPlanError(err, 'تعذر تحديث حالة الجلسة.'));
    }
  };

  const handleDeletePlan = async (planId: string) => {
    if (!profile?.uid) return;
    const previous = planItems;
    setPlanItems((prev) => prev.filter((p) => p.id !== planId));
    try {
      await deleteStudyPlanItem(profile.uid, planId);
    } catch (err: any) {
      setPlanItems(previous);
      setPlanError(formatPlanError(err, 'تعذر حذف الجلسة.'));
    }
  };

  return (
    <div id="study-plan-view" className="space-y-6 pb-20 md:pb-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <BookOpen className="w-6 h-6 text-blue-600 dark:text-blue-400" />
            <span>{language === 'en' ? 'Smart Study Plan & Mistake Bank' : 'خطة الدراسة الذكية وبنك الأخطاء'}</span>
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            راجع أخطاءك السابقة كبطاقات تعليمية، ونظّم جدولك الأسبوعي نحو امتحانات توجيهي 2009.
          </p>
        </div>
      </div>

      {/* Sub-tabs */}
      <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-slate-800/70 w-fit">
        {[
          { id: 'mistakes' as const, label: `بنك الأخطاء للمراجعة (${mistakes.length})` },
          { id: 'plan' as const, label: `الخطة الذكية الأسبوعية (${planItems.length})` },
          { id: 'dates' as const, label: 'جدول امتحانات توجيهي 2009' },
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

      {planError && (
        <div
          id="study-plan-error-banner"
          className="px-4 py-3 rounded-xl border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-xs font-bold text-red-700 dark:text-red-300 flex items-center justify-between gap-2"
        >
          <span className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{planError}</span>
          </span>
          <button
            type="button"
            onClick={() => setPlanError(null)}
            className="text-red-500 hover:text-red-700 cursor-pointer shrink-0"
          >
            إغلاق
          </button>
        </div>
      )}

      {isLoading ? (
        <div className="py-16 flex flex-col items-center justify-center gap-2 text-xs text-slate-400">
          <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
          <span>جارٍ تحليل سجل امتحاناتك وخطتك الدراسية...</span>
        </div>
      ) : (
        <>
          {/* TAB 1: Mistake Bank (Strictly Passive Study Flashcards — NO Exam Retake) */}
          {subTab === 'mistakes' && (
            <div className="space-y-5">
              {/* Subject Weakness Bars */}
              {analytics.length > 0 && (
                <div className="p-4 sm:p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111625] space-y-3">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    تحليل الدقة حسب المادة
                  </h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {analytics.map((item) => (
                      <div key={item.subjectName} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-slate-700 dark:text-slate-200">
                            {item.subjectName}
                          </span>
                          <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                            {item.accuracy}% ({item.correctCount}/{item.totalQuestions})
                          </span>
                        </div>
                        <div className="w-full h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              item.accuracy >= 80
                                ? 'bg-emerald-500'
                                : item.accuracy >= 60
                                ? 'bg-amber-500'
                                : 'bg-rose-500'
                            }`}
                            style={{ width: `${item.accuracy}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Subject Filter */}
              {mistakes.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {subjectList.map((subj) => (
                    <button
                      key={subj}
                      type="button"
                      onClick={() => setSubjectFilter(subj)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
                        subjectFilter === subj
                          ? 'bg-blue-600 text-white'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {subj === 'all' ? 'جميع المواد' : subj}
                    </button>
                  ))}
                </div>
              )}

              {/* Flashcards */}
              {filteredMistakes.length === 0 ? (
                <div className="py-12 px-4 text-center rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111625] space-y-2">
                  <CheckCircle2 className="w-9 h-9 text-emerald-500 mx-auto" />
                  <h3 className="text-sm font-bold text-slate-800 dark:text-white">
                    سجل نظيف بدون أخطاء!
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                    أي سؤال تُخطئ به في امتحاناتك المستقبلية سيُحفظ هنا تلقائياً كبطاقة مراجعة مع الشرح والخطوات.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {filteredMistakes.map((item) => {
                    const cardKey = `${item.attemptId}_${item.questionId}`;
                    const state = revealedCards[cardKey] || {};
                    const correctLetter = OPTION_LETTERS[item.correctAnswer] || '';
                    const studentLetter =
                      item.studentAnswer !== null && item.studentAnswer !== undefined
                        ? OPTION_LETTERS[item.studentAnswer] || ''
                        : 'لم يُجب';

                    return (
                      <div
                        key={cardKey}
                        className="p-4 sm:p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111625] space-y-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                          <span>{item.examSubject} · {item.examTitle}</span>
                          <span>بطاقة مراجعة (للقراءة والفهم)</span>
                        </div>

                        <p className="text-sm font-bold text-slate-900 dark:text-white leading-relaxed">
                          {item.questionText}
                        </p>

                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          {item.hint && (
                            <button
                              type="button"
                              onClick={() =>
                                setRevealedCards((prev) => ({
                                  ...prev,
                                  [cardKey]: { ...state, hint: !state.hint },
                                }))
                              }
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800 text-xs font-bold cursor-pointer"
                            >
                              <Lightbulb className="w-3.5 h-3.5" />
                              <span>{state.hint ? 'إخفاء التلميح' : 'إظهار التلميح'}</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() =>
                              setRevealedCards((prev) => ({
                                ...prev,
                                [cardKey]: { ...state, answer: !state.answer },
                              }))
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>{state.answer ? 'إخفاء الحل والشرح' : 'إظهار الإجابة النموذجية والشرح'}</span>
                          </button>
                        </div>

                        {state.hint && item.hint && (
                          <div className="p-3 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200">
                            <span className="font-bold">تلميح: </span>
                            {item.hint}
                          </div>
                        )}

                        {state.answer && (
                          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2 text-xs">
                            <div className="flex flex-wrap items-center gap-3">
                              <span className="text-rose-600 dark:text-rose-400 font-bold">
                                إجابتك السابقة: {studentLetter}
                                {item.studentAnswer !== null && item.options[item.studentAnswer]
                                  ? ` (${item.options[item.studentAnswer]})`
                                  : ''}
                              </span>
                              <span className="text-emerald-700 dark:text-emerald-400 font-bold">
                                الإجابة النموذجية: {correctLetter} ({item.options[item.correctAnswer] || ''})
                              </span>
                            </div>
                            <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                              {item.explanation}
                            </p>
                            {item.solutionSteps && item.solutionSteps.length > 0 && (
                              <ul className="list-disc pr-5 space-y-1 text-slate-600 dark:text-slate-300">
                                {item.solutionSteps.map((step, idx) => (
                                  <li key={idx}>{step}</li>
                                ))}
                              </ul>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 2: Smart Weekly Plan */}
          {subTab === 'plan' && (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111625] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <Sparkles className="w-4 h-4 text-blue-600" />
                    <span>توليد خطة أسبوعية ذكية</span>
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    تقترح جلسات مركزة لفرعك ({profile?.branch || 'علمي'}) وتمنح الأولوية للمواد ذات الدقة الأقل.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={isGenerating}
                  onClick={handleGeneratePlan}
                  className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  {isGenerating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                  <span>توليد خطة الأسبوع</span>
                </button>
              </div>

              {/* Add custom plan item */}
              <form
                onSubmit={handleAddPlanItem}
                className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111625] grid grid-cols-1 sm:grid-cols-4 gap-2.5"
              >
                <input
                  type="text"
                  required
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="أضف جلسة مذاكرة جديدة..."
                  className="sm:col-span-2 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#182032] text-xs"
                />
                <input
                  type="text"
                  value={newSubjectName}
                  onChange={(e) => setNewSubjectName(e.target.value)}
                  placeholder="المادة"
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#182032] text-xs"
                />
                <div className="flex items-center gap-2">
                  <input
                    type="date"
                    value={newDate}
                    onChange={(e) => setNewDate(e.target.value)}
                    className="flex-1 px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#182032] text-xs"
                  />
                  <button
                    type="submit"
                    disabled={isAddingItem || !newTitle.trim()}
                    className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white text-xs font-bold flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>إضافة</span>
                  </button>
                </div>
              </form>

              {planItems.length === 0 ? (
                <div className="py-10 text-center rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111625] text-xs text-slate-400">
                  لا توجد مهام مجدولة بعد. اضغط «توليد خطة الأسبوع» أو أضف جلسة مخصصة أعلاه.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {planItems.map((item) => (
                    <div
                      key={item.id}
                      className="p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111625] flex items-center justify-between gap-3"
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <button
                          type="button"
                          onClick={() => handleTogglePlan(item)}
                          className={`mt-0.5 cursor-pointer ${
                            item.completed ? 'text-emerald-500' : 'text-slate-300 dark:text-slate-600'
                          }`}
                        >
                          {item.completed ? <CheckCircle2 className="w-5 h-5" /> : <Circle className="w-5 h-5" />}
                        </button>
                        <div className="min-w-0">
                          <div
                            className={`text-xs sm:text-sm font-bold ${
                              item.completed ? 'line-through text-slate-400' : 'text-slate-900 dark:text-white'
                            }`}
                          >
                            {item.title}
                          </div>
                          <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                            <span>{item.subjectNameAr}</span>
                            <span aria-hidden="true">·</span>
                            <span>{item.targetDate}</span>
                            <span aria-hidden="true">·</span>
                            <span>{item.durationMinutes} دقيقة</span>
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeletePlan(item.id)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 cursor-pointer shrink-0"
                        title="حذف"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 3: Tawjihi 2009 Exam Schedule Countdowns */}
          {subTab === 'dates' && (
            <div className="space-y-3">
              <div className="p-3.5 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 text-xs text-blue-800 dark:text-blue-200 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>المواعيد التالية تقديرية استرشادية لدورة حزيران 2027 (توجيهي 2009) لمساعدتك على ترتيب أولويات المراجعة.</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                {relevantScheduleDates.map((d) => {
                  const targetMs = new Date(d.dateIso).getTime();
                  const diffDays = Math.max(0, Math.ceil((targetMs - Date.now()) / 86400000));
                  return (
                    <div
                      key={d.id}
                      className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111625] space-y-2"
                    >
                      <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="w-3.5 h-3.5 text-blue-500" />
                          <span>{d.branch}</span>
                        </span>
                        <span className="tabular-nums">
                          {new Date(d.dateIso).toLocaleDateString('ar-EG')}
                        </span>
                      </div>
                      <h4 className="font-bold text-sm text-slate-900 dark:text-white">
                        {language === 'en' ? d.subjectEn : d.subjectAr}
                      </h4>
                      <div className="flex items-center gap-1.5 text-xs font-bold text-blue-600 dark:text-blue-400 tabular-nums">
                        <Clock className="w-3.5 h-3.5" />
                        <span>متبقٍ {diffDays} يوماً</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};
