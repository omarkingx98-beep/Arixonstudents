import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  orderBy,
  query,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { db, sanitizeFirestoreData } from './firebase';
import { getUserExamHistory } from './examService';
import type { MistakeQuestionItem, StudyPlanItem, SubjectId } from '../types';

export interface TawjihiScheduleDate {
  id: string;
  subjectAr: string;
  subjectEn: string;
  branch: 'علمي' | 'أدبي' | 'مشترك';
  dateIso: string;
}

export const TAWJIHI_2009_EXAM_DATES: TawjihiScheduleDate[] = [
  { id: 'd_islamic', subjectAr: 'التربية الإسلامية', subjectEn: 'Islamic Studies', branch: 'مشترك', dateIso: '2027-06-15T09:00:00Z' },
  { id: 'd_arabic', subjectAr: 'اللغة العربية', subjectEn: 'Arabic Language', branch: 'مشترك', dateIso: '2027-06-18T09:00:00Z' },
  { id: 'd_english', subjectAr: 'اللغة الإنجليزية', subjectEn: 'English Language', branch: 'مشترك', dateIso: '2027-06-21T09:00:00Z' },
  { id: 'd_physics', subjectAr: 'الفيزياء', subjectEn: 'Physics', branch: 'علمي', dateIso: '2027-06-24T09:00:00Z' },
  { id: 'd_chemistry', subjectAr: 'الكيمياء', subjectEn: 'Chemistry', branch: 'علمي', dateIso: '2027-06-27T09:00:00Z' },
  { id: 'd_math_sci', subjectAr: 'الرياضيات العلمي', subjectEn: 'Scientific Math', branch: 'علمي', dateIso: '2027-06-30T09:00:00Z' },
  { id: 'd_history', subjectAr: 'تاريخ الأردن', subjectEn: 'Jordan History', branch: 'أدبي', dateIso: '2027-06-24T09:00:00Z' },
  { id: 'd_math_lit', subjectAr: 'الرياضيات الأدبي', subjectEn: 'Literary Math', branch: 'أدبي', dateIso: '2027-06-27T09:00:00Z' },
  { id: 'd_cs', subjectAr: 'علوم الحاسوب', subjectEn: 'Computer Science', branch: 'أدبي', dateIso: '2027-06-30T09:00:00Z' },
];

export interface SubjectWeaknessSummary {
  subjectName: string;
  totalQuestions: number;
  correctCount: number;
  wrongCount: number;
  accuracy: number;
}

export async function getMistakeQuestionsAndAnalytics(userId: string): Promise<{
  mistakes: MistakeQuestionItem[];
  subjectAnalytics: SubjectWeaknessSummary[];
}> {
  const history = await getUserExamHistory(userId);
  const mistakes: MistakeQuestionItem[] = [];
  const subjMap = new Map<string, { total: number; correct: number; wrong: number }>();

  for (const att of history) {
    const subjLabel = att.examSubject || att.examTitle || 'مادة عامة';
    const reviews = Array.isArray(att.reviews) ? att.reviews : [];
    const cur = subjMap.get(subjLabel) || { total: 0, correct: 0, wrong: 0 };

    if (reviews.length > 0) {
      for (const r of reviews) {
        cur.total += 1;
        if (r.isCorrect) {
          cur.correct += 1;
        } else {
          cur.wrong += 1;
          mistakes.push({
            attemptId: att.id,
            examId: att.examId,
            examTitle: att.examTitle || 'امتحان وزاري',
            examSubject: subjLabel,
            questionId: r.questionId,
            questionText: r.questionText,
            options: r.options || [],
            studentAnswer: r.studentAnswer,
            correctAnswer: r.correctAnswer,
            explanation: r.explanation || 'راجع القاعدة الأساسية لهذا السؤال في المنهاج.',
            hint: r.hint,
            solutionSteps: r.solutionSteps,
            submittedAt: att.submittedAt || att.startedAt,
          });
        }
      }
    } else {
      const c = Number(att.correctCount ?? att.correctAnswers ?? 0);
      const w = Number(att.wrongCount ?? att.wrongAnswers ?? 0);
      cur.total += c + w;
      cur.correct += c;
      cur.wrong += w;
    }

    subjMap.set(subjLabel, cur);
  }

  const subjectAnalytics: SubjectWeaknessSummary[] = Array.from(subjMap.entries())
    .filter(([, v]) => v.total > 0)
    .map(([subjectName, v]) => ({
      subjectName,
      totalQuestions: v.total,
      correctCount: v.correct,
      wrongCount: v.wrong,
      accuracy: Math.round((v.correct / v.total) * 100),
    }))
    .sort((a, b) => a.accuracy - b.accuracy);

  return { mistakes, subjectAnalytics };
}

export async function fetchStudyPlanItems(userId: string): Promise<StudyPlanItem[]> {
  try {
    const q = query(collection(db, 'users', userId, 'studyPlan'), orderBy('targetDate', 'asc'));
    const snap = await getDocs(q);
    const items: StudyPlanItem[] = [];
    snap.forEach((d) => items.push({ ...(d.data() as StudyPlanItem), id: d.id }));
    return items;
  } catch (err: any) {
    const code = String(err?.code || '').toLowerCase();
    const msg = String(err?.message || '').toLowerCase();
    if (code.includes('permission-denied') || msg.includes('insufficient permissions')) {
      throw err;
    }
    try {
      const snap = await getDocs(collection(db, 'users', userId, 'studyPlan'));
      const items: StudyPlanItem[] = [];
      snap.forEach((d) => items.push({ ...(d.data() as StudyPlanItem), id: d.id }));
      items.sort((a, b) => String(a.targetDate || '').localeCompare(String(b.targetDate || '')));
      return items;
    } catch (fallbackErr) {
      console.warn('[studyPlanService] fetch error:', fallbackErr);
      throw fallbackErr;
    }
  }
}

export async function addStudyPlanItem(
  userId: string,
  item: Omit<StudyPlanItem, 'id' | 'userId' | 'createdAt' | 'completed'>
): Promise<StudyPlanItem> {
  const id = `plan_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const fullItem: StudyPlanItem = {
    ...item,
    id,
    userId,
    completed: false,
    createdAt: new Date().toISOString(),
  };
  await setDoc(doc(db, 'users', userId, 'studyPlan', id), sanitizeFirestoreData(fullItem));
  return fullItem;
}

export async function toggleStudyPlanItem(
  userId: string,
  planId: string,
  completed: boolean
): Promise<void> {
  await updateDoc(doc(db, 'users', userId, 'studyPlan', planId), { completed });
}

export async function deleteStudyPlanItem(userId: string, planId: string): Promise<void> {
  await deleteDoc(doc(db, 'users', userId, 'studyPlan', planId));
}

export async function generateSmartWeeklyPlan(
  userId: string,
  branch: string,
  weakSubjects: SubjectWeaknessSummary[]
): Promise<StudyPlanItem[]> {
  const today = new Date();
  const formatDate = (offsetDays: number) => {
    const d = new Date(today.getTime() + offsetDays * 86400000);
    return d.toISOString().slice(0, 10);
  };

  const defaults: Array<{ subject: SubjectId; subjectNameAr: string; title: string; priority: 'high' | 'medium' | 'low'; minutes: number }> =
    branch === 'أدبي'
      ? [
          { subject: 'arabic', subjectNameAr: 'اللغة العربية التخصص', title: 'مراجعة كسر همزة إنّ والنقد الأدبي + 10 أسئلة مراجعة', priority: 'high', minutes: 45 },
          { subject: 'math', subjectNameAr: 'الرياضيات الأدبي', title: 'حل تمارين الاقترانات الأسية والمشتقات', priority: 'high', minutes: 50 },
          { subject: 'history', subjectNameAr: 'تاريخ الأردن', title: 'تلخيص محاور الاستقلال ودستور 1952', priority: 'medium', minutes: 35 },
          { subject: 'english', subjectNameAr: 'اللغة الإنجليزية', title: 'مراجعة الأزمنة والـ Reported Speech', priority: 'medium', minutes: 40 },
          { subject: 'computer', subjectNameAr: 'علوم الحاسوب', title: 'التحويل بين أنظمة العد والبوابات المنطقية', priority: 'medium', minutes: 40 },
        ]
      : [
          { subject: 'physics', subjectNameAr: 'الفيزياء', title: 'مراجعة الزخم الخطي والتصادمات وحفظ الطاقة', priority: 'high', minutes: 50 },
          { subject: 'chemistry', subjectNameAr: 'الكيمياء', title: 'مراجعة الأعداد الكمومية والتوزيع الإلكتروني', priority: 'high', minutes: 45 },
          { subject: 'arabic', subjectNameAr: 'اللغة العربية', title: 'مراجعة سورة يوسف ومهارات الاتصال', priority: 'medium', minutes: 35 },
          { subject: 'islamic_studies', subjectNameAr: 'التربية الإسلامية', title: 'منهج التعامل مع القرآن الكريم والسنة', priority: 'low', minutes: 30 },
          { subject: 'english', subjectNameAr: 'اللغة الإنجليزية', title: 'مراجعة المبني للمجهول والجمل الشرطية', priority: 'medium', minutes: 40 },
        ];

  // Prioritize weak subjects discovered from real attempt analytics
  const weakest = weakSubjects[0];
  if (weakest && weakest.accuracy < 85) {
    defaults.unshift({
      subject: 'all',
      subjectNameAr: weakest.subjectName,
      title: `جلسة تقوية مركزة: ${weakest.subjectName} (دقتك الحالية ${weakest.accuracy}%)`,
      priority: 'high',
      minutes: 45,
    });
  }

  const created: StudyPlanItem[] = [];
  for (let i = 0; i < Math.min(defaults.length, 5); i++) {
    const d = defaults[i];
    const item = await addStudyPlanItem(userId, {
      subject: d.subject,
      subjectNameAr: d.subjectNameAr,
      title: d.title,
      targetDate: formatDate(i),
      durationMinutes: d.minutes,
      priority: d.priority,
      notes: 'خطة مولّدة ذكياً بناءً على مسارك ونتائجك',
    });
    created.push(item);
  }
  return created;
}
