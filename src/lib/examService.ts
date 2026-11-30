import { 
  collection, 
  doc, 
  getDoc, 
  getDocs, 
  limit,
  orderBy,
  setDoc, 
  updateDoc, 
  query, 
  where, 
  runTransaction
} from 'firebase/firestore';
import { db, auth } from './firebase';
import type { 
  Exam, 
  Question, 
  ExamAttempt, 
  QuestionReview, 
  SubjectId, 
  UserProfile 
} from '../types';
import { 
  FIRST_EXAM, 
  FIRST_EXAM_ID, 
  FIRST_EXAM_QUESTIONS,
} from '../data/firstExamData';
import {
  LITERARY_EXAM,
  LITERARY_EXAM_ID,
  LITERARY_EXAM_QUESTIONS,
} from '../data/literaryExamData';
import {
  ISLAMIC_EXAM,
  ISLAMIC_EXAM_ID,
  ISLAMIC_EXAM_QUESTIONS,
} from '../data/islamicExamData';
import {
  CHEMISTRY_EXAM,
  CHEMISTRY_EXAM_ID,
  CHEMISTRY_EXAM_QUESTIONS,
} from '../data/chemistryQuantumExamData';
import {
  LITERARY_BRANCH_EXAMS,
  LITERARY_BRANCH_QUESTIONS_BY_EXAM,
  getLiteraryBranchExamById,
  getLiteraryBranchQuestionsByExam,
} from '../data/literaryBranchExamsData';
import {
  deletePendingSubmission,
  getActiveOfflineAttemptById,
  getActiveOfflineAttemptsForUser,
  getDownloadedPackagesForUser,
  getOfflinePackage,
  getPendingSubmissionById,
  getPendingSubmissionsForUser,
  upsertPendingSubmission,
} from './offlineDb';
import {
  extractAnswersMapFromAttempt,
  isCorruptArabicPointsReviewList,
  isCorruptChemistryReviewList,
  isCorruptPhysicsOrYusufReviewList,
  normalizeAttemptMetrics,
  repairArabicMinisterialReviewsIfNeeded,
  repairChemistryReviewsIfNeeded,
} from './attemptMetrics';
import { ensureExamResultNotification } from './notificationService';

/**
 * Ensures initial ministerial exams and questions exist in Firestore for all branches.
 * Automatically runs on app launch so real data is present in Firestore without manual setup.
 */
export async function seedFirstExamIfMissing(): Promise<void> {
  try {
    // 1. Seed Physics exam (Scientific branch)
    const examDocRef = doc(db, 'exams', FIRST_EXAM_ID);
    const examSnap = await getDoc(examDocRef);

    const needsPhysicsSeeding = !examSnap.exists() || 
      examSnap.data()?.durationMinutes !== 35 || 
      examSnap.data()?.questionCount !== 20 ||
      examSnap.data()?.allowOffline !== true;

    if (needsPhysicsSeeding) {
      console.log('Seeding full 20-question Physics Exam into Firestore...');
      await setDoc(examDocRef, FIRST_EXAM, { merge: true });

      for (const q of FIRST_EXAM_QUESTIONS) {
        const qRef = doc(db, 'exams', FIRST_EXAM_ID, 'questions', q.id);
        const publicQuestionData: Question = {
          id: q.id,
          examId: FIRST_EXAM_ID,
          order: q.order,
          questionText: q.questionText,
          options: q.options,
          difficulty: q.difficulty,
          source: q.source,
          points: q.points,
          questionType: q.questionType,
          hint: q.hint,
        };
        await setDoc(qRef, publicQuestionData, { merge: true });
      }
    }

    // 2. Seed Arabic exam (Literary & Common branch)
    const litDocRef = doc(db, 'exams', LITERARY_EXAM_ID);
    const litSnap = await getDoc(litDocRef);
    const litData = litSnap.exists() ? litSnap.data() : null;

    const needsLitSeeding = !litSnap.exists() || 
      litData?.questionCount !== 20 ||
      litData?.totalPoints !== 100 ||
      litData?.allowOffline !== true;

    if (needsLitSeeding) {
      console.log('Seeding full 20-question Arabic Exam (100 points) into Firestore...');
      await setDoc(litDocRef, LITERARY_EXAM, { merge: true });

      for (const q of LITERARY_EXAM_QUESTIONS) {
        const qRef = doc(db, 'exams', LITERARY_EXAM_ID, 'questions', q.id);
        const publicQuestionData: Question = {
          id: q.id,
          examId: LITERARY_EXAM_ID,
          order: q.order,
          questionText: q.questionText,
          options: q.options,
          difficulty: q.difficulty,
          source: q.source,
          points: q.points,
          questionType: q.questionType,
        };
        await setDoc(qRef, publicQuestionData, { merge: true });
      }
    }

    // 3. Seed Islamic Studies exam (Unit 1, Lesson 1: منهج التعامل مع القرآن والسنة)
    const islDocRef = doc(db, 'exams', ISLAMIC_EXAM_ID);
    const islSnap = await getDoc(islDocRef);
    const islData = islSnap.exists() ? islSnap.data() : null;

    const needsIslSeeding = !islSnap.exists() || 
      islData?.subject !== 'islamic_studies' ||
      islData?.totalPoints !== 20 ||
      islData?.subjectNameAr !== 'التربية الإسلامية' ||
      islData?.questionCount !== 20 ||
      islData?.durationMinutes !== 35 ||
      islData?.allowOffline !== true;

    if (needsIslSeeding) {
      console.log('Seeding full 20-question Islamic Studies Exam into Firestore...');
      await setDoc(islDocRef, ISLAMIC_EXAM, { merge: true });

      for (const q of ISLAMIC_EXAM_QUESTIONS) {
        const qRef = doc(db, 'exams', ISLAMIC_EXAM_ID, 'questions', q.id);
        const publicQuestionData: Question = {
          id: q.id,
          examId: ISLAMIC_EXAM_ID,
          order: q.order,
          questionText: q.questionText,
          options: q.options,
          difficulty: q.difficulty,
          source: q.source,
          points: q.points,
          questionType: q.questionType,
          hint: q.hint,
        };
        await setDoc(qRef, publicQuestionData, { merge: true });

        // Also seed answerKeys subcollection
        const keyRef = doc(db, 'exams', ISLAMIC_EXAM_ID, 'answerKeys', q.id);
        await setDoc(keyRef, {
          id: q.id,
          correctAnswer: q.correctAnswer,
          explanation: q.explanation,
          hint: q.hint || null,
        }, { merge: true });
      }
    }

    // 4. Seed Offline-Ready Chemistry Exam (Quantum Numbers & Atomic Orbitals)
    const chemDocRef = doc(db, 'exams', CHEMISTRY_EXAM_ID);
    const chemSnap = await getDoc(chemDocRef);
    const chemData = chemSnap.exists() ? chemSnap.data() : null;

    const needsChemSeeding =
      !chemSnap.exists() ||
      chemData?.allowOffline !== true ||
      chemData?.questionCount !== 10 ||
      chemData?.totalPoints !== 100 ||
      Number(chemData?.version || 1) < Number(CHEMISTRY_EXAM.version || 2);

    if (needsChemSeeding) {
      console.log('Seeding offline-ready 10-question Chemistry Exam into Firestore...');
      await setDoc(chemDocRef, CHEMISTRY_EXAM, { merge: true });

      for (const q of CHEMISTRY_EXAM_QUESTIONS) {
        const qRef = doc(db, 'exams', CHEMISTRY_EXAM_ID, 'questions', q.id);
        const publicQuestionData: Question = {
          id: q.id,
          examId: CHEMISTRY_EXAM_ID,
          order: q.order,
          questionText: q.questionText,
          options: q.options,
          difficulty: q.difficulty,
          source: q.source,
          points: q.points,
          questionType: q.questionType,
          hint: q.hint,
        };
        await setDoc(qRef, publicQuestionData, { merge: true });

        const keyRef = doc(db, 'exams', CHEMISTRY_EXAM_ID, 'answerKeys', q.id);
        await setDoc(keyRef, {
          id: q.id,
          correctAnswer: q.correctAnswer,
          explanation: q.explanation,
          hint: q.hint || null,
        }, { merge: true });
      }
    }

    // 5. Seed the 7 Literary & Common Tawjihi 2009 Exams
    for (const litBranchExam of LITERARY_BRANCH_EXAMS) {
      const ref = doc(db, 'exams', litBranchExam.id);
      const snap = await getDoc(ref);
      const existing = snap.exists() ? snap.data() : null;
      const needsSeeding =
        !snap.exists() ||
        existing?.allowOffline !== true ||
        existing?.totalPoints !== litBranchExam.totalPoints ||
        existing?.questionCount !== litBranchExam.questionCount;

      if (needsSeeding) {
        await setDoc(ref, litBranchExam, { merge: true });
        const qs = LITERARY_BRANCH_QUESTIONS_BY_EXAM[litBranchExam.id] || [];
        for (const q of qs) {
          const qRef = doc(db, 'exams', litBranchExam.id, 'questions', q.id);
          await setDoc(
            qRef,
            {
              id: q.id,
              examId: litBranchExam.id,
              order: q.order,
              questionText: q.questionText,
              options: q.options,
              difficulty: q.difficulty,
              source: q.source,
              points: q.points,
              questionType: q.questionType,
              hint: q.hint || null,
            },
            { merge: true }
          );
          const keyRef = doc(db, 'exams', litBranchExam.id, 'answerKeys', q.id);
          await setDoc(
            keyRef,
            {
              id: q.id,
              correctAnswer: q.correctAnswer,
              explanation: q.explanation || '',
              hint: q.hint || null,
            },
            { merge: true }
          );
        }
      }
    }
  } catch (error) {
    console.warn('Seeding check/create note:', error);
  }
}

/**
 * Fetch all published exams from Firestore, dynamically enriched with the user's attempt status
 */
export async function getExamsList(
  subjectFilter?: SubjectId, 
  currentUserId?: string,
  userBranch?: string
): Promise<Exam[]> {
  try {
    // Make sure first exam is seeded
    await seedFirstExamIfMissing();

    // Clean up any legacy un-scoped completed exam keys that contaminated localStorage across users
    if (typeof window !== 'undefined') {
      try {
        const keysToRemove: string[] = [];
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && k.startsWith('arixon_completed_exam_')) {
            keysToRemove.push(k);
          }
        }
        for (const k of keysToRemove) {
          localStorage.removeItem(k);
        }
      } catch {}
    }

    const examsRef = collection(db, 'exams');
    let q = query(examsRef, where('published', '==', true));

    if (subjectFilter && subjectFilter !== 'all') {
      q = query(examsRef, where('published', '==', true), where('subject', '==', subjectFilter));
    }

    const snapshot = await getDocs(q);
    const exams: Exam[] = [];

    // Also get all user attempts if user is signed in to mark completed/in_progress
    const userSubmittedAttempts: Record<string, ExamAttempt> = {};
    const userInProgressAttempts: Record<string, ExamAttempt> = {};

    if (currentUserId) {
      const attemptsRef = collection(db, 'attempts');
      const attemptsQuery = query(attemptsRef, where('userId', '==', currentUserId));
      const attemptsSnap = await getDocs(attemptsQuery);
      attemptsSnap.forEach((d) => {
        const att = { ...(d.data() as ExamAttempt), id: d.id };
        if (att.status === 'submitted' || att.status === 'submitted_pending') {
          let mergedAtt = att;
          try {
            const localCached = localStorage.getItem(`arixon_attempt_${att.id}`);
            if (localCached) {
              const parsed = JSON.parse(localCached);
              if (parsed && parsed.userId === currentUserId) {
                if (att.status === 'submitted_pending' && parsed.status === 'submitted') {
                  mergedAtt = { ...att, ...parsed, status: 'submitted' };
                } else if (!att.reviews?.length && Array.isArray(parsed.reviews) && parsed.reviews.length > 0) {
                  mergedAtt = { ...att, reviews: parsed.reviews };
                }
              }
            }
          } catch {}
          const prev = userSubmittedAttempts[mergedAtt.examId];
          if (!prev || new Date(mergedAtt.submittedAt || 0) > new Date(prev.submittedAt || 0)) {
            userSubmittedAttempts[mergedAtt.examId] = mergedAtt;
          }
        } else if (att.status === 'in_progress') {
          // If locally recorded as submitted, prefer completed status
          try {
            const localCached = localStorage.getItem(`arixon_attempt_${att.id}`);
            if (localCached) {
              const parsed = JSON.parse(localCached);
              if ((parsed.status === 'submitted' || (parsed.score !== undefined && parsed.score !== null)) && parsed.userId === currentUserId) {
                userSubmittedAttempts[att.examId] = { ...att, ...parsed, status: parsed.status || 'submitted' };
                return;
              }
            }
          } catch {}
          userInProgressAttempts[att.examId] = att;
        }
      });
    }

    snapshot.forEach((docSnapshot) => {
      const data = docSnapshot.data() as Exam;
      const examObj: Exam = {
        ...data,
        id: docSnapshot.id,
      };

      // Account Isolation: Strictly purge any user attempt status or score leaked on exam documents
      delete (examObj as any).userAttemptStatus;
      delete (examObj as any).userScore;
      delete (examObj as any).userLastAttemptId;
      delete (examObj as any).score;
      delete (examObj as any).completed;
      examObj.userAttemptStatus = 'not_started';
      examObj.userScore = undefined;
      examObj.userLastAttemptId = undefined;

      // Canonical override for official ministerial exams to ensure 100% accurate subject and points
      if (examObj.id === ISLAMIC_EXAM_ID || examObj.id === 'exam_islamic_tw2009_01' || examObj.title?.includes('التربية الإسلامية')) {
        examObj.subject = 'islamic_studies';
        examObj.subjectNameAr = 'التربية الإسلامية';
        examObj.totalPoints = 20;
        examObj.questionCount = 20;
        examObj.durationMinutes = 35;
        examObj.branch = 'مشترك';
      } else if (examObj.id === FIRST_EXAM_ID || examObj.id === 'exam_physics_tw2009_01' || (examObj.title?.includes('الفيزياء') && examObj.title?.includes('الزخم'))) {
        examObj.subject = 'physics';
        examObj.subjectNameAr = 'الفيزياء';
        examObj.totalPoints = 100;
        examObj.questionCount = 20;
        examObj.durationMinutes = 35;
        examObj.branch = 'علمي';
      } else if (examObj.id === LITERARY_EXAM_ID || examObj.id === 'exam_arabic_tw2009_01' || (examObj.title?.includes('اللغة العربية') && examObj.title?.includes('مهارات'))) {
        examObj.subject = 'arabic';
        examObj.subjectNameAr = 'اللغة العربية';
        examObj.totalPoints = 100;
        examObj.questionCount = 20;
        examObj.durationMinutes = 30;
        examObj.branch = 'مشترك';
      }
      examObj.allowRetake = false;
      examObj.allowOffline = examObj.allowOffline === false ? false : true;

      // Status check: do not show unpublished, draft, or archived exams to students
      const st = (examObj.status as string) || (examObj.published ? 'published' : 'draft');
      if (st === 'unpublished' || st === 'archived' || st === 'draft' || examObj.published === false) {
        return;
      }

      // Branch filtration: strict separation between Literary and Scientific tracks
      if (userBranch && userBranch !== 'all') {
        const examBranch = (examObj as any).branch;
        const examSub = examObj.subject;

        // Literary track (أدبي): strictly exclude scientific-only subjects
        if (userBranch === 'أدبي') {
          const isScientificContent = 
            ['physics', 'chemistry', 'biology', 'geology'].includes(examSub) || 
            examBranch === 'علمي' ||
            (examObj.title && (examObj.title.includes('فيزياء') || examObj.title.includes('كيمياء') || examObj.title.includes('أحياء') || examObj.title.includes('جيولوجيا') || examObj.title.includes('الزخم'))) ||
            (examObj.lesson && (examObj.lesson.includes('فيزياء') || examObj.lesson.includes('كيمياء') || examObj.lesson.includes('أحياء') || examObj.lesson.includes('الزخم')));
          if (isScientificContent) {
            return; // Never show Physics/Chemistry/Biology/Geology in Literary
          }
        }

        // Scientific track (علمي): strictly exclude literary-only subjects
        if (userBranch === 'علمي') {
          const isLiteraryContent = 
            ['history', 'geography', 'financial_culture'].includes(examSub) || 
            examBranch === 'أدبي' ||
            (examObj.title && (examObj.title.includes('تاريخ') || examObj.title.includes('جغرافيا') || examObj.title.includes('مالية') || examObj.title.includes('قضايا'))) ||
            (examObj.lesson && (examObj.lesson.includes('تاريخ') || examObj.lesson.includes('جغرافيا') || examObj.lesson.includes('مالية')));
          if (isLiteraryContent) {
            return; // Never show History/Geography/Financial Culture in Scientific
          }
        }

        // Target branch check: if exam has a specific branch requirement
        if (examBranch && examBranch !== 'all' && examBranch !== 'مشترك') {
          if (examBranch !== userBranch) {
            return;
          }
        }
      }

      // Student attempt status: strictly scoped to currentUserId
      if (currentUserId) {
        let att = userSubmittedAttempts[examObj.id];

        // Safe fallback: check ONLY user-scoped completed exam cache
        if (!att && typeof window !== 'undefined') {
          try {
            const rawCompleted = localStorage.getItem(`arixon_completed_${currentUserId}_${examObj.id}`);
            if (rawCompleted) {
              const parsed = JSON.parse(rawCompleted);
              if (parsed && parsed.userId === currentUserId && parsed.attemptId) {
                att = {
                  id: parsed.attemptId,
                  examId: examObj.id,
                  userId: currentUserId,
                  status: 'submitted',
                  score: parsed.score ?? 0,
                  submittedAt: parsed.submittedAt || new Date().toISOString(),
                } as ExamAttempt;
              }
            }
          } catch {}
        }

        if (att) {
          const normalized = normalizeAttemptMetrics(att);
          examObj.userAttemptStatus = att.status === 'submitted_pending' ? 'submitted_pending' : 'completed';
          examObj.userLastAttemptId = att.id;
          examObj.userScore = normalized.score;
        } else if (userInProgressAttempts[examObj.id]) {
          const inProgressAtt = userInProgressAttempts[examObj.id];
          const isExpired = new Date(inProgressAtt.expectedEndAt).getTime() < Date.now();
          if (!isExpired) {
            examObj.userAttemptStatus = 'in_progress';
            examObj.userLastAttemptId = inProgressAtt.id;
            examObj.userAttemptExpectedEndAt = inProgressAtt.expectedEndAt;
          } else {
            // Expired attempt -> locked as completed
            examObj.userAttemptStatus = 'completed';
            examObj.userLastAttemptId = inProgressAtt.id;
            examObj.userScore = inProgressAtt.score ?? 0;
          }
        } else {
          examObj.userAttemptStatus = 'not_started';
          examObj.userLastAttemptId = undefined;
          examObj.userScore = undefined;
        }
      }

      exams.push(examObj);
    });

    // Ensure official ministerial exams are present if missing from Firestore query
    const ensureOfficialExam = (officialExam: Exam) => {
      const existingIdx = exams.findIndex(e => e.id === officialExam.id || (e.title && e.title.includes(officialExam.subjectNameAr) && e.lesson === officialExam.lesson));
      if (existingIdx !== -1) {
        // Enforce canonical metadata on the existing exam
        exams[existingIdx].subject = officialExam.subject;
        exams[existingIdx].subjectNameAr = officialExam.subjectNameAr;
        exams[existingIdx].totalPoints = officialExam.totalPoints;
        exams[existingIdx].questionCount = officialExam.questionCount;
        exams[existingIdx].durationMinutes = officialExam.durationMinutes;
        exams[existingIdx].branch = officialExam.branch;
        return;
      }

      // Subject filtration
      if (subjectFilter && subjectFilter !== 'all' && officialExam.subject !== subjectFilter) {
        return;
      }

      // Branch filtration
      if (userBranch && userBranch !== 'all') {
        if (userBranch === 'أدبي' && officialExam.branch === 'علمي') return;
        if (userBranch === 'علمي' && officialExam.branch === 'أدبي') return;
      }

      const examObj: Exam = { ...officialExam };
      delete (examObj as any).userAttemptStatus;
      delete (examObj as any).userScore;
      delete (examObj as any).userLastAttemptId;
      examObj.userAttemptStatus = 'not_started';
      examObj.userScore = undefined;
      examObj.userLastAttemptId = undefined;

      if (currentUserId) {
        let att = userSubmittedAttempts[examObj.id];
        if (!att && typeof window !== 'undefined') {
          try {
            const rawCompleted = localStorage.getItem(`arixon_completed_${currentUserId}_${examObj.id}`);
            if (rawCompleted) {
              const parsed = JSON.parse(rawCompleted);
              if (parsed && parsed.userId === currentUserId && parsed.attemptId) {
                att = {
                  id: parsed.attemptId,
                  examId: examObj.id,
                  userId: currentUserId,
                  status: 'submitted',
                  score: parsed.score ?? 0,
                  submittedAt: parsed.submittedAt || new Date().toISOString(),
                } as ExamAttempt;
              }
            }
          } catch {}
        }

        if (att) {
          const normalized = normalizeAttemptMetrics(att);
          examObj.userAttemptStatus = att.status === 'submitted_pending' ? 'submitted_pending' : 'completed';
          examObj.userLastAttemptId = att.id;
          examObj.userScore = normalized.score;
        } else if (userInProgressAttempts[examObj.id]) {
          const inProgressAtt = userInProgressAttempts[examObj.id];
          const isExpired = new Date(inProgressAtt.expectedEndAt).getTime() < Date.now();
          if (!isExpired) {
            examObj.userAttemptStatus = 'in_progress';
            examObj.userLastAttemptId = inProgressAtt.id;
            examObj.userAttemptExpectedEndAt = inProgressAtt.expectedEndAt;
          } else {
            examObj.userAttemptStatus = 'completed';
            examObj.userLastAttemptId = inProgressAtt.id;
            examObj.userScore = inProgressAtt.score ?? 0;
          }
        } else {
          examObj.userAttemptStatus = 'not_started';
          examObj.userLastAttemptId = undefined;
          examObj.userScore = undefined;
        }
      }

      exams.push(examObj);
    };

    ensureOfficialExam(ISLAMIC_EXAM);
    ensureOfficialExam(FIRST_EXAM);
    ensureOfficialExam(LITERARY_EXAM);
    ensureOfficialExam(CHEMISTRY_EXAM);
    for (const litBranchExam of LITERARY_BRANCH_EXAMS) {
      ensureOfficialExam(litBranchExam);
    }

    // Enrich with pending or active offline attempts so status badges reflect offline work before sync completes
    if (currentUserId) {
      const [pendingOffline, activeOffline] = await Promise.all([
        getPendingSubmissionsForUser(currentUserId),
        getActiveOfflineAttemptsForUser(currentUserId),
      ]);
      for (const p of pendingOffline) {
        const ex = exams.find((e) => e.id === p.examId);
        if (ex && ex.userAttemptStatus !== 'completed') {
          const normalized = normalizeAttemptMetrics(p.provisionalAttempt);
          ex.userAttemptStatus = 'submitted_pending';
          ex.userLastAttemptId = p.id;
          ex.userScore = normalized.score;
        }
      }
      for (const a of activeOffline) {
        const ex = exams.find((e) => e.id === a.examId);
        if (ex && ex.userAttemptStatus === 'not_started') {
          ex.userAttemptStatus = 'in_progress';
          ex.userLastAttemptId = a.id;
          ex.userAttemptExpectedEndAt = a.expectedEndAt;
        }
      }
    }

    // Deterministic sort by createdAt descending, then branch, then id
    exams.sort((a, b) => {
      const timeDiff = new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      if (timeDiff !== 0) return timeDiff;
      const branchCmp = String(a.branch || '').localeCompare(String(b.branch || ''), 'ar');
      if (branchCmp !== 0) return branchCmp;
      return a.id.localeCompare(b.id);
    });

    return exams;
  } catch (error) {
    console.error('Error in getExamsList:', error);
    // Offline fallback: read user's downloaded exam packages + pending/active offline attempts from IndexedDB
    if (currentUserId) {
      try {
        const [pkgs, pendingOffline, activeOffline] = await Promise.all([
          getDownloadedPackagesForUser(currentUserId),
          getPendingSubmissionsForUser(currentUserId),
          getActiveOfflineAttemptsForUser(currentUserId),
        ]);
        if (pkgs.length > 0) {
          return pkgs
            .map((p) => {
              const ex: Exam = { ...p.exam, allowOffline: true };
              const pending = pendingOffline.find((item) => item.examId === ex.id);
              const active = activeOffline.find((item) => item.examId === ex.id);
              if (pending) {
                ex.userAttemptStatus = 'submitted_pending';
                ex.userLastAttemptId = pending.id;
                ex.userScore = pending.provisionalAttempt.score ?? undefined;
              } else if (active) {
                ex.userAttemptStatus = 'in_progress';
                ex.userLastAttemptId = active.id;
                ex.userAttemptExpectedEndAt = active.expectedEndAt;
              } else {
                ex.userAttemptStatus = 'not_started';
              }
              return ex;
            })
            .filter((ex) => !subjectFilter || subjectFilter === 'all' || ex.subject === subjectFilter);
        }
      } catch {}
    }
    return [];
  }
}

/**
 * Fetch a single exam details
 */
export async function getExamById(examId: string): Promise<Exam | null> {
  try {
    const examDoc = await getDoc(doc(db, 'exams', examId));
    if (examDoc.exists()) {
      return { id: examDoc.id, ...(examDoc.data() as Omit<Exam, 'id'>) };
    }
    if (examId === ISLAMIC_EXAM_ID || examId === 'exam_islamic_tw2009_01') {
      return ISLAMIC_EXAM;
    }
    if (examId === FIRST_EXAM_ID || examId === 'exam_physics_tw2009_01') {
      return FIRST_EXAM;
    }
    if (examId === LITERARY_EXAM_ID || examId === 'exam_arabic_tw2009_01') {
      return LITERARY_EXAM;
    }
    if (examId === CHEMISTRY_EXAM_ID) {
      return CHEMISTRY_EXAM;
    }
    const litExam = getLiteraryBranchExamById(examId);
    if (litExam) return litExam;
    return null;
  } catch (error) {
    console.error('Error fetching exam by ID:', error);
    const uid = auth.currentUser?.uid;
    if (uid) {
      const pkg = await getOfflinePackage(uid, examId).catch(() => null);
      if (pkg) return pkg.exam;
    }
    if (examId === ISLAMIC_EXAM_ID || examId === 'exam_islamic_tw2009_01') {
      return ISLAMIC_EXAM;
    }
    if (examId === FIRST_EXAM_ID || examId === 'exam_physics_tw2009_01') {
      return FIRST_EXAM;
    }
    if (examId === LITERARY_EXAM_ID || examId === 'exam_arabic_tw2009_01') {
      return LITERARY_EXAM;
    }
    if (examId === CHEMISTRY_EXAM_ID) {
      return CHEMISTRY_EXAM;
    }
    const litExam = getLiteraryBranchExamById(examId);
    if (litExam) return litExam;
    return null;
  }
}

/**
 * Fetch questions for an exam without exposing correct answers or explanations
 */
export async function getExamQuestions(examId: string): Promise<Question[]> {
  // First, retrieve the exam document to know its intended question count, subject, and title
  let examObj: Exam | null = null;
  try {
    const examDoc = await getDoc(doc(db, 'exams', examId));
    if (examDoc.exists()) {
      examObj = { id: examDoc.id, ...(examDoc.data() as Omit<Exam, 'id'>) };
    }
  } catch (err) {
    console.warn('Note reading exam metadata in getExamQuestions:', err);
  }

  const isMinisterialArabic = 
    examId === LITERARY_EXAM_ID || 
    examId === 'exam_arabic_tw2009_01';

  const isMinisterialPhysics = 
    examId === FIRST_EXAM_ID || 
    examId === 'exam_physics_tw2009_01';

  const isMinisterialIslamic = 
    examId === ISLAMIC_EXAM_ID || 
    examId === 'exam_islamic_tw2009_01';

  try {
    const qCol = collection(db, 'exams', examId, 'questions');
    const snap = await getDocs(qCol);
    const questions: Question[] = [];

    snap.forEach((d) => {
      const data = d.data() as Question;
      questions.push({
        id: d.id,
        examId,
        questionText: data.questionText,
        options: data.options,
        difficulty: data.difficulty,
        source: data.source,
        points: isMinisterialArabic ? 5 : data.points,
        order: typeof data.order === 'number' ? data.order : 999999,
        questionType: data.questionType,
        media: data.media,
        hint: data.hint,
      });
    });

    questions.sort((a, b) => a.order - b.order);

    // If subcollection returned questions, ALWAYS return them intact
    if (questions.length > 0) {
      return questions;
    }

    // Fallback ONLY for the official ministerial exams if Firestore subcollection is empty
    if (isMinisterialArabic) {
      return LITERARY_EXAM_QUESTIONS.map(q => ({
        id: q.id,
        examId,
        questionText: q.questionText,
        options: q.options,
        difficulty: q.difficulty,
        source: q.source,
        points: q.points,
        order: q.order,
        questionType: q.questionType,
        hint: q.hint,
      }));
    }

    if (isMinisterialPhysics) {
      return FIRST_EXAM_QUESTIONS.map(q => ({
        id: q.id,
        examId,
        questionText: q.questionText,
        options: q.options,
        difficulty: q.difficulty,
        source: q.source,
        points: q.points,
        order: q.order,
        questionType: q.questionType,
        hint: q.hint,
      }));
    }

    if (isMinisterialIslamic) {
      return ISLAMIC_EXAM_QUESTIONS.map(q => ({
        id: q.id,
        examId,
        questionText: q.questionText,
        options: q.options,
        difficulty: q.difficulty,
        source: q.source,
        points: q.points,
        order: q.order,
        questionType: q.questionType,
        hint: q.hint,
      }));
    }

    if (examId === CHEMISTRY_EXAM_ID) {
      return CHEMISTRY_EXAM_QUESTIONS.map(q => ({
        id: q.id,
        examId,
        questionText: q.questionText,
        options: q.options,
        difficulty: q.difficulty,
        source: q.source,
        points: q.points,
        order: q.order,
        questionType: q.questionType,
        hint: q.hint,
      }));
    }

    const litBranchQs = getLiteraryBranchQuestionsByExam(examId);
    if (litBranchQs.length > 0) {
      return litBranchQs.map(q => ({
        id: q.id,
        examId,
        questionText: q.questionText,
        options: q.options,
        difficulty: q.difficulty,
        source: q.source,
        points: q.points,
        order: q.order,
        questionType: q.questionType,
        hint: q.hint,
      }));
    }

    return [];
  } catch (error) {
    console.error('Error fetching exam questions:', error);
    const uid = auth.currentUser?.uid;
    if (uid) {
      const pkg = await getOfflinePackage(uid, examId).catch(() => null);
      if (pkg && pkg.questions.length > 0) return pkg.questions;
    }
    if (isMinisterialArabic) {
      return LITERARY_EXAM_QUESTIONS.map(q => ({
        id: q.id,
        examId,
        questionText: q.questionText,
        options: q.options,
        difficulty: q.difficulty,
        source: q.source,
        points: q.points,
        order: q.order,
        questionType: q.questionType,
        hint: q.hint,
      }));
    }
    if (isMinisterialPhysics) {
      return FIRST_EXAM_QUESTIONS.map(q => ({
        id: q.id,
        examId,
        questionText: q.questionText,
        options: q.options,
        difficulty: q.difficulty,
        source: q.source,
        points: q.points,
        order: q.order,
        questionType: q.questionType,
        hint: q.hint,
      }));
    }
    if (isMinisterialIslamic) {
      return ISLAMIC_EXAM_QUESTIONS.map(q => ({
        id: q.id,
        examId,
        questionText: q.questionText,
        options: q.options,
        difficulty: q.difficulty,
        source: q.source,
        points: q.points,
        order: q.order,
        questionType: q.questionType,
        hint: q.hint,
      }));
    }
    if (examId === CHEMISTRY_EXAM_ID) {
      return CHEMISTRY_EXAM_QUESTIONS.map(q => ({
        id: q.id,
        examId,
        questionText: q.questionText,
        options: q.options,
        difficulty: q.difficulty,
        source: q.source,
        points: q.points,
        order: q.order,
        questionType: q.questionType,
        hint: q.hint,
      }));
    }
    const litBranchQs = getLiteraryBranchQuestionsByExam(examId);
    if (litBranchQs.length > 0) {
      return litBranchQs.map(q => ({
        id: q.id,
        examId,
        questionText: q.questionText,
        options: q.options,
        difficulty: q.difficulty,
        source: q.source,
        points: q.points,
        order: q.order,
        questionType: q.questionType,
        hint: q.hint,
      }));
    }
    return [];
  }
}

/**
 * Start or resume an exam attempt for a user.
 * Strictly enforces ONE attempt per student per exam (no retakes allowed).
 */
export async function startOrResumeAttempt(
  examId: string, 
  userId: string, 
  userDisplayName?: string,
  _isRetake = false
): Promise<{ attempt: ExamAttempt; questions: Question[]; isResumed: boolean }> {
  const exam = await getExamById(examId);
  if (!exam) {
    throw new Error('الامتحان غير موجود.');
  }

  // 1. Check for existing attempts for this user and exam
  const attemptsRef = collection(db, 'attempts');
  const q = query(
    attemptsRef, 
    where('userId', '==', userId), 
    where('examId', '==', examId)
  );
  const snap = await getDocs(q);

  let inProgressAttempt: ExamAttempt | null = null;
  let completedAttempt: ExamAttempt | null = null;

  snap.forEach((d) => {
    const data = d.data() as ExamAttempt;
    if (data.status === 'in_progress') {
      inProgressAttempt = { ...data, id: d.id };
    } else if (data.status === 'submitted' || data.status === 'submitted_pending') {
      if (!completedAttempt || new Date(data.submittedAt || 0) > new Date(completedAttempt.submittedAt || 0)) {
        completedAttempt = { ...data, id: d.id };
      }
    }
  });

  // Also check pending offline submissions so a student cannot re-start a completed offline exam
  if (!completedAttempt) {
    const pendingList = await getPendingSubmissionsForUser(userId).catch(() => []);
    const pendingForExam = pendingList.find((p) => p.examId === examId);
    if (pendingForExam) {
      completedAttempt = pendingForExam.provisionalAttempt;
    }
  }

  // Strictly enforce 1-attempt-only: never start a new attempt if already submitted
  if (completedAttempt) {
    const questions = await getExamQuestions(examId);
    return { attempt: completedAttempt, questions, isResumed: true };
  }

  // If there is an active in_progress attempt, check whether time has expired
  if (inProgressAttempt) {
    const inProg = inProgressAttempt as ExamAttempt;
    const now = Date.now();
    const end = new Date(inProg.expectedEndAt).getTime();
    if (now < end) {
      let cachedLastQ: number | undefined = typeof inProg.lastQuestionIndex === 'number' ? inProg.lastQuestionIndex : undefined;
      try {
        const rawIdx = localStorage.getItem(`arixon_attempt_last_q_${inProg.id}`);
        if (rawIdx !== null) {
          const parsedIdx = parseInt(rawIdx, 10);
          if (!isNaN(parsedIdx) && parsedIdx >= 0) {
            cachedLastQ = parsedIdx;
          }
        }
      } catch {}
      const questions = await getExamQuestions(examId);
      return { attempt: { ...inProg, lastQuestionIndex: cachedLastQ ?? 0 }, questions, isResumed: true };
    } else if (now >= end) {
      // Auto-submit expired attempt so it transitions to submitted and never hangs
      console.log(`[ExamService] In-progress attempt ${inProg.id} has expired. Auto-submitting...`);
      try {
        const savedAns = await getSavedAnswersForAttempt(inProg.id);
        const autoSub = await submitExamAttempt(inProg.id, userId, savedAns);
        const questions = await getExamQuestions(examId);
        return { attempt: autoSub, questions, isResumed: true };
      } catch (autoErr) {
        console.warn('[ExamService] Auto-submit expired attempt error:', autoErr);
      }
    }
  }

  // Create initial attempt (single attempt only)
  const startedAt = new Date();
  const durationMs = (exam.durationMinutes || 20) * 60 * 1000;
  const expectedEndAt = new Date(startedAt.getTime() + durationMs);

  const attemptId = `att_${userId.slice(0, 8)}_${examId}_${Date.now()}`;
  const firestoreAttemptPayload = {
    id: attemptId,
    userId,
    examId,
    examVersion: exam.version || 1,
    examTitle: exam.title,
    examSubject: exam.subjectNameAr || exam.subject,
    lesson: exam.lesson,
    totalPoints: exam.totalPoints,
    questionCount: exam.questionCount || 20,
    startedAt: startedAt.toISOString(),
    expectedEndAt: expectedEndAt.toISOString(),
    submittedAt: null,
    status: 'in_progress' as const,
    lastSavedAt: startedAt.toISOString(),
    lastQuestionIndex: 0,
    userDisplayName: userDisplayName || undefined,
    isRetake: false,
  };

  const newAttempt: ExamAttempt = {
    ...firestoreAttemptPayload,
    score: null,
    pointsEarned: 0,
    correctAnswers: 0,
    wrongAnswers: 0,
    unanswered: 0,
    durationSeconds: 0,
  };

  const attemptDocRef = doc(db, 'attempts', attemptId);
  try {
    // Strip undefined fields and obey firestore.rules create constraint (no score/pointsEarned/reviews on create)
    const cleanPayload: Record<string, any> = {};
    for (const [k, v] of Object.entries(firestoreAttemptPayload)) {
      if (v !== undefined) cleanPayload[k] = v;
    }
    await setDoc(attemptDocRef, cleanPayload);
  } catch (err: any) {
    console.warn('Could not save attempt to Firestore, saving to local cache:', err?.message);
  }
  try {
    localStorage.setItem(`arixon_attempt_${attemptId}`, JSON.stringify(newAttempt));
    localStorage.setItem(`arixon_attempt_last_q_${attemptId}`, '0');
  } catch {}

  const questions = await getExamQuestions(examId);
  return { attempt: newAttempt, questions, isResumed: false };
}

/**
 * Save user's selected answer for a question with diagnostic Step B logging
 */
export async function saveQuestionAnswer(
  attemptId: string, 
  questionId: string, 
  selectedAnswer: number | null
): Promise<void> {
  // Always save in localStorage as instant reliable backup
  try {
    const localAnswersKey = `arixon_attempt_answers_${attemptId}`;
    const existing = JSON.parse(localStorage.getItem(localAnswersKey) || '{}');
    existing[questionId] = selectedAnswer;
    localStorage.setItem(localAnswersKey, JSON.stringify(existing));
  } catch {}

  console.log(`[ExamSubmission] Step B: Saving answer in attempts/${attemptId}/answers/${questionId} (value: ${selectedAnswer})`);

  try {
    const answerRef = doc(db, 'attempts', attemptId, 'answers', questionId);
    const now = new Date().toISOString();
    await setDoc(answerRef, {
      questionId,
      selectedAnswer,
      answeredAt: now,
      updatedAt: now,
    });

    // Touch attempt lastSavedAt
    const attemptRef = doc(db, 'attempts', attemptId);
    await updateDoc(attemptRef, {
      lastSavedAt: now,
    });
    console.log(`[ExamSubmission] Step B: Successfully wrote answer to attempts/${attemptId}/answers/${questionId}`);
  } catch (error: any) {
    console.warn(`[ExamSubmission] Step B: Firestore answer write failed for ${questionId} (saved locally): code=${error?.code}, message=${error?.message}`);
  }
}

/**
 * Persist current question index so resuming opens on the exact last question
 */
export async function updateAttemptLastQuestionIndex(
  attemptId: string,
  questionIndex: number
): Promise<void> {
  try {
    localStorage.setItem(`arixon_attempt_last_q_${attemptId}`, String(questionIndex));
  } catch {}

  try {
    const attemptRef = doc(db, 'attempts', attemptId);
    await updateDoc(attemptRef, {
      lastQuestionIndex: questionIndex,
      lastSavedAt: new Date().toISOString(),
    });
  } catch {}
}

/**
 * Best-effort flush of all in-memory answers + lastQuestionIndex to Firestore (used on Save & Exit, visibilitychange, pagehide)
 */
export async function flushAttemptState(
  attemptId: string,
  answers: Record<string, number | null>,
  lastQuestionIndex?: number
): Promise<void> {
  try {
    localStorage.setItem(`arixon_attempt_answers_${attemptId}`, JSON.stringify(answers));
    if (typeof lastQuestionIndex === 'number') {
      localStorage.setItem(`arixon_attempt_last_q_${attemptId}`, String(lastQuestionIndex));
    }
  } catch {}

  const now = new Date().toISOString();
  const entries = Object.entries(answers).filter(([_, val]) => val !== null && val !== undefined);
  const ops: Promise<any>[] = entries.map(([qId, val]) =>
    setDoc(
      doc(db, 'attempts', attemptId, 'answers', qId),
      {
        questionId: qId,
        selectedAnswer: val,
        answeredAt: now,
        updatedAt: now,
      },
      { merge: true }
    ).catch(() => null)
  );

  const attemptPatch: Record<string, any> = { lastSavedAt: now };
  if (typeof lastQuestionIndex === 'number') {
    attemptPatch.lastQuestionIndex = lastQuestionIndex;
  }
  ops.push(updateDoc(doc(db, 'attempts', attemptId), attemptPatch).catch(() => null));

  await Promise.race([
    Promise.allSettled(ops),
    new Promise((resolve) => setTimeout(resolve, 1800)),
  ]);
}

/**
 * Fetch all saved answers for an active attempt (merges Firestore & localStorage fallback)
 */
export async function getSavedAnswersForAttempt(attemptId: string): Promise<Record<string, number | null>> {
  let localAnswers: Record<string, number | null> = {};
  try {
    const localAnswersKey = `arixon_attempt_answers_${attemptId}`;
    const raw = localStorage.getItem(localAnswersKey);
    if (raw) localAnswers = JSON.parse(raw) || {};
  } catch {}

  try {
    const answersCol = collection(db, 'attempts', attemptId, 'answers');
    const snap = await getDocs(answersCol);
    const firestoreAnswers: Record<string, number | null> = {};
    snap.forEach((d) => {
      const data = d.data();
      const key = data.questionId || d.id;
      if (data.selectedAnswer !== undefined) {
        firestoreAnswers[key] = data.selectedAnswer;
      }
    });
    const merged = { ...localAnswers, ...firestoreAnswers };
    if (Object.keys(merged).length > 0) {
      return merged;
    }
  } catch (error) {
    console.warn('Could not fetch saved answers from Firestore, falling back to local storage:', error);
  }

  return localAnswers;
}

async function fetchServerAttemptReview(attemptId: string): Promise<{ attempt?: ExamAttempt; reviews?: QuestionReview[] } | null> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return null;
  if (!auth.currentUser) return null;
  try {
    const idToken = await auth.currentUser.getIdToken();
    if (!idToken) return null;
    const res = await fetch(`/api/exams/grade?action=review&attemptId=${encodeURIComponent(attemptId)}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!res.ok) return null;
    const json = await res.json().catch(() => null);
    if (!json?.ok) return null;
    const repairedAttempt: ExamAttempt | undefined = json.attempt
      ? {
          ...json.attempt,
          id: json.attempt.id || attemptId,
          reviews: json.reviews || json.attempt.reviews || [],
        }
      : undefined;
    if (repairedAttempt) {
      try {
        localStorage.setItem(`arixon_attempt_${attemptId}`, JSON.stringify(repairedAttempt));
      } catch {}
    }
    return { attempt: repairedAttempt, reviews: json.reviews || repairedAttempt?.reviews || [] };
  } catch {
    return null;
  }
}

/**
 * Get an attempt by ID (hydrates local cache and auto-heals corrupt/0% submitted attempts via server)
 */
export async function getAttemptById(attemptId: string, userId: string): Promise<ExamAttempt | null> {
  let result: ExamAttempt | null = null;

  if (attemptId.startsWith('offline_')) {
    const pending = await getPendingSubmissionById(userId, attemptId);
    if (pending) result = pending.provisionalAttempt;
    if (!result) {
      const active = await getActiveOfflineAttemptById(userId, attemptId);
      if (active) result = active.attemptMeta;
    }
  }

  if (!result) {
    try {
      const attemptDoc = await getDoc(doc(db, 'attempts', attemptId));
      if (attemptDoc.exists()) {
        const data = attemptDoc.data() as ExamAttempt;
        if (data.userId === userId) {
          result = { ...data, id: attemptDoc.id };
        }
      }
    } catch {}
  }

  try {
    const raw = localStorage.getItem(`arixon_attempt_${attemptId}`);
    if (raw) {
      const parsed = JSON.parse(raw) as ExamAttempt;
      if (parsed && parsed.userId === userId) {
        if (!result) {
          result = parsed;
        } else {
          if (result.status === 'submitted_pending' && parsed.status === 'submitted') {
            result = { ...result, ...parsed, status: 'submitted' };
          }
          if ((!result.reviews || result.reviews.length === 0) && Array.isArray(parsed.reviews) && parsed.reviews.length > 0) {
            result = { ...result, reviews: parsed.reviews };
          }
        }
      }
    }
  } catch {}

  if (!result) return null;

  // Authoritative server check if submitted attempt is missing reviews, has corrupt keys, or stuck at 0% with answers
  if (result.status === 'submitted' || result.status === 'submitted_pending') {
    const revArr = Array.isArray(result.reviews) ? result.reviews : [];
    const ansMap = extractAnswersMapFromAttempt(result, revArr);
    const hasAnswers = Object.values(ansMap).some((v) => v !== null && v !== undefined);
    const needsServerReview =
      (revArr.length === 0 && (hasAnswers || result.status === 'submitted')) ||
      (Number(result.score ?? 0) === 0 && hasAnswers) ||
      isCorruptChemistryReviewList(result.examId, revArr) ||
      isCorruptArabicPointsReviewList(result.examId, revArr) ||
      isCorruptPhysicsOrYusufReviewList(result.examId, revArr);

    if (needsServerReview && (typeof navigator === 'undefined' || navigator.onLine)) {
      const serverData = await fetchServerAttemptReview(attemptId);
      if (serverData?.attempt) {
        result = {
          ...result,
          ...serverData.attempt,
          id: attemptId,
          reviews: serverData.reviews || serverData.attempt.reviews || result.reviews,
        };
      }
    }
  }

  return result;
}

/**
 * Fetch student's completed exam attempts history
 */
export async function getUserExamHistory(userId: string): Promise<ExamAttempt[]> {
  const pendingOffline = await getPendingSubmissionsForUser(userId).catch(() => []);
  const pendingMap = new Map<string, ExamAttempt>();
  for (const p of pendingOffline) {
    pendingMap.set(p.id, p.provisionalAttempt);
  }

  const enrichAttemptForDisplay = async (rawAtt: ExamAttempt): Promise<ExamAttempt> => {
    let merged: ExamAttempt = { ...rawAtt };
    try {
      const localRaw = localStorage.getItem(`arixon_attempt_${rawAtt.id}`);
      if (localRaw) {
        const parsed = JSON.parse(localRaw) as ExamAttempt;
        if (parsed && parsed.userId === userId) {
          if (merged.status === 'submitted_pending' && parsed.status === 'submitted') {
            merged = { ...merged, ...parsed, status: 'submitted' };
          } else if ((!merged.reviews || merged.reviews.length === 0) && Array.isArray(parsed.reviews) && parsed.reviews.length > 0) {
            merged = { ...merged, reviews: parsed.reviews };
          }
        }
      }
    } catch {}

    const pendingCounterpart = pendingMap.get(merged.id);
    if (pendingCounterpart) {
      if (merged.status === 'submitted_pending' && (!merged.reviews || merged.reviews.length === 0) && pendingCounterpart.reviews?.length) {
        merged = { ...merged, reviews: pendingCounterpart.reviews };
      }
    }

    if (!merged.reviews || merged.reviews.length === 0) {
      const builtinBank = getBuiltInQuestionsForExam(merged.examId);
      const hasKnownBuiltinKeys = builtinBank.some((q) => typeof (q as any).correctAnswer === 'number');
      if (builtinBank.length > 0 && hasKnownBuiltinKeys) {
        const ans = extractAnswersMapFromAttempt(merged);
        const subAns = Object.keys(ans).length === 0 ? await getSavedAnswersForAttempt(merged.id).catch(() => ({})) : {};
        const finalAns = { ...subAns, ...ans };
        if (Object.values(finalAns).some((v) => v !== null && v !== undefined)) {
          merged.reviews = buildReviewsFromQuestionBank(merged.examId, builtinBank, finalAns);
        }
      }
    } else {
      if (isCorruptChemistryReviewList(merged.examId, merged.reviews)) {
        merged.reviews = repairChemistryReviewsIfNeeded(merged.examId, merged.reviews, extractAnswersMapFromAttempt(merged));
      }
      if (isCorruptArabicPointsReviewList(merged.examId, merged.reviews)) {
        merged.reviews = repairArabicMinisterialReviewsIfNeeded(merged.examId, merged.reviews);
      }
    }

    const norm = normalizeAttemptMetrics(merged);
    return {
      ...merged,
      totalPoints: merged.examId === LITERARY_EXAM_ID ? 100 : merged.totalPoints,
      score: norm.score,
      correctAnswers: norm.correctCount,
      correctCount: norm.correctCount,
      wrongAnswers: norm.wrongCount,
      wrongCount: norm.wrongCount,
      unanswered: norm.unansweredCount,
      unansweredCount: norm.unansweredCount,
      durationSeconds: norm.durationSeconds,
      durationUsed: norm.durationSeconds,
      pointsEarned: merged.status === 'submitted_pending' ? 0 : norm.officialPointsEarned,
    };
  };

  const collectLocalAttemptsForUser = (): { completed: ExamAttempt[]; allByExam: Map<string, ExamAttempt> } => {
    const completed: ExamAttempt[] = [];
    const allByExam = new Map<string, ExamAttempt>();
    if (typeof window === 'undefined') return { completed, allByExam };
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key) continue;
        if (key.startsWith('arixon_attempt_') && !key.startsWith('arixon_attempt_answers_') && !key.startsWith('arixon_attempt_last_q_')) {
          const raw = localStorage.getItem(key);
          if (!raw) continue;
          const parsed = JSON.parse(raw) as ExamAttempt;
          if (parsed && parsed.userId === userId) {
            if (parsed.examId) allByExam.set(parsed.examId, parsed);
            if (
              parsed.status === 'submitted' ||
              parsed.status === 'submitted_pending' ||
              (parsed.status as string) === 'completed'
            ) {
              completed.push(parsed);
            }
          }
        }
      }
    } catch {}
    return { completed, allByExam };
  };

  const deduplicateByExam = (items: ExamAttempt[]): ExamAttempt[] => {
    const byExam = new Map<string, ExamAttempt>();
    for (const att of items) {
      const key = att.examId || att.id;
      const existing = byExam.get(key);
      if (!existing) {
        byExam.set(key, att);
        continue;
      }
      const attIsOfficial = att.status === 'submitted';
      const exIsOfficial = existing.status === 'submitted';
      if (attIsOfficial && !exIsOfficial) {
        byExam.set(key, att);
      } else if (attIsOfficial === exIsOfficial) {
        const tA = new Date(att.submittedAt || att.startedAt || 0).getTime();
        const tB = new Date(existing.submittedAt || existing.startedAt || 0).getTime();
        if (tA >= tB) byExam.set(key, att);
      }
    }
    const deduped = Array.from(byExam.values());
    deduped.sort((a, b) => new Date(b.submittedAt || b.startedAt || 0).getTime() - new Date(a.submittedAt || a.startedAt || 0).getTime());
    return deduped;
  };

  try {
    // Query solely by userId (single-field index, immune to missing composite index errors)
    const attemptsRef = collection(db, 'attempts');
    const [snap, userDocSnap] = await Promise.all([
      getDocs(query(attemptsRef, where('userId', '==', userId))),
      getDoc(doc(db, 'users', userId)).catch(() => null),
    ]);

    const completedExamIds: string[] = userDocSnap?.exists() && Array.isArray((userDocSnap.data() as any).completedExamIds)
      ? (userDocSnap.data() as any).completedExamIds
      : [];
    const completedSet = new Set<string>(completedExamIds);

    const rawHistory: ExamAttempt[] = [];
    const seenIds = new Set<string>();
    const anyByExamId = new Map<string, ExamAttempt>();
    const nowMs = Date.now();

    snap.forEach((d) => {
      const data = { ...(d.data() as ExamAttempt), id: d.id };
      if (data.examId) {
        const prev = anyByExamId.get(data.examId);
        if (!prev || data.status === 'submitted') {
          anyByExamId.set(data.examId, data);
        }
      }
      const expectedEndMs = data.expectedEndAt ? new Date(data.expectedEndAt).getTime() : 0;
      const isExpiredInProgress =
        data.status === 'in_progress' && ((expectedEndMs > 0 && expectedEndMs < nowMs) || (data.examId && completedSet.has(data.examId)));

      if (
        data.status === 'submitted' ||
        data.status === 'submitted_pending' ||
        (data.status as string) === 'completed' ||
        isExpiredInProgress
      ) {
        seenIds.add(d.id);
        rawHistory.push(isExpiredInProgress ? { ...data, status: 'submitted', submittedAt: data.submittedAt || data.expectedEndAt || data.startedAt } : data);
      }
    });

    for (const [id, att] of pendingMap.entries()) {
      if (!seenIds.has(id)) {
        seenIds.add(id);
        rawHistory.push(att);
      }
    }

    const { completed: localCompleted, allByExam: localAllByExam } = collectLocalAttemptsForUser();
    for (const localAtt of localCompleted) {
      if (!seenIds.has(localAtt.id)) {
        seenIds.add(localAtt.id);
        rawHistory.push(localAtt);
      }
    }

    // Cross-check completedExamIds on user profile so ALL completed exams appear even if an attempt doc was hidden/in_progress
    const presentExamIds = new Set(rawHistory.map((r) => r.examId).filter(Boolean));
    for (const exId of completedExamIds) {
      if (!exId || presentExamIds.has(exId)) continue;
      const fromAny = anyByExamId.get(exId) || localAllByExam.get(exId);
      if (fromAny) {
        rawHistory.push({ ...fromAny, status: 'submitted', submittedAt: fromAny.submittedAt || fromAny.lastSavedAt || fromAny.startedAt });
        presentExamIds.add(exId);
        continue;
      }
      let compMeta: any = null;
      try {
        const compRaw = localStorage.getItem(`arixon_completed_${userId}_${exId}`);
        if (compRaw) compMeta = JSON.parse(compRaw);
      } catch {}
      const examObj = await getExamById(exId).catch(() => null);
      if (examObj || compMeta) {
        const fallbackIso = compMeta?.submittedAt || new Date().toISOString();
        rawHistory.push({
          id: compMeta?.attemptId || `completed_${userId}_${exId}`,
          userId,
          examId: exId,
          examTitle: examObj?.title || compMeta?.examTitle || exId,
          examSubject: examObj?.subjectNameAr || examObj?.subject || '',
          lesson: examObj?.lesson || '',
          totalPoints: exId === LITERARY_EXAM_ID ? 100 : (examObj?.totalPoints || 100),
          questionCount: examObj?.questionCount || 20,
          status: 'submitted',
          startedAt: compMeta?.submittedAt || examObj?.createdAt || fallbackIso,
          expectedEndAt: fallbackIso,
          submittedAt: fallbackIso,
          lastSavedAt: fallbackIso,
          score: typeof compMeta?.score === 'number' ? compMeta.score : 0,
          pointsEarned: 0,
          correctAnswers: 0,
          wrongAnswers: 0,
          unanswered: 0,
          durationSeconds: 0,
          answers: {},
        });
        presentExamIds.add(exId);
      }
    }

    const enriched = await Promise.all(rawHistory.map((att) => enrichAttemptForDisplay(att)));
    return deduplicateByExam(enriched);
  } catch (error) {
    console.error('Error fetching exam history:', error);
    const { completed: localCompleted } = collectLocalAttemptsForUser();
    const fallbackItems: ExamAttempt[] = [...Array.from(pendingMap.values())];
    const seenIds = new Set(fallbackItems.map((a) => a.id));
    for (const localAtt of localCompleted) {
      if (!seenIds.has(localAtt.id)) {
        fallbackItems.push(localAtt);
      }
    }
    const vals = await Promise.all(fallbackItems.map((att) => enrichAttemptForDisplay(att)));
    return deduplicateByExam(vals);
  }
}

/**
 * Submit and Grade Exam with server-time validation, scoring, and atomic profile points update.
 * Authoritative Server-Side Grading via /api/exams/grade with comprehensive diagnostic logging.
 */
export async function submitExamAttempt(
  attemptId: string, 
  userId: string,
  answersOverride?: Record<string, number | null>
): Promise<ExamAttempt> {
  // 1. Gather all answers from state override or storage
  const savedAnswers: Record<string, number | null> = { ...(answersOverride || await getSavedAnswersForAttempt(attemptId)) };

  // Fetch current attempt document from Firestore or local cache
  let attemptData: any = {};
  try {
    const attemptDoc = await getDoc(doc(db, 'attempts', attemptId));
    if (attemptDoc.exists()) {
      attemptData = attemptDoc.data() || {};
    }
  } catch (attErr) {
    console.warn(`[ExamSubmission] Notice reading attempt document ${attemptId}:`, attErr);
  }

  // (أ) Step A Diagnostic Log: Answer count in state before submit
  console.log(`[ExamSubmission] Step A: State answers count before submit: ${Object.keys(savedAnswers).length}`, savedAnswers);

  // (ب) Step B Diagnostic Log & Batch Write: Write answers to attempts/{id}/answers in parallel (max 2.5s)
  console.log(`[ExamSubmission] Step B: Writing all ${Object.keys(savedAnswers).length} answers in parallel...`);
  const answerEntries = Object.entries(savedAnswers).filter(([_, val]) => val !== null && val !== undefined);
  if (answerEntries.length > 0) {
    const writePromises = answerEntries.map(async ([qId, val]) => {
      try {
        const answerRef = doc(db, 'attempts', attemptId, 'answers', qId);
        const now = new Date().toISOString();
        await setDoc(answerRef, {
          questionId: qId,
          selectedAnswer: val,
          answeredAt: now,
          updatedAt: now,
        }, { merge: true });
      } catch (saveErr: any) {
        console.warn(`[ExamSubmission] Step B: Answer write warning for [${qId}]: code=${saveErr?.code}, message=${saveErr?.message}`);
      }
    });

    await Promise.race([
      Promise.allSettled(writePromises),
      new Promise((resolve) => setTimeout(resolve, 2500)),
    ]);
    console.log(`[ExamSubmission] Step B: Answers parallel sync complete.`);
  }

  // (ج) Step C: Grading request to /api/exams/grade with 20s timeout and up to 2 auto-retries
  console.log(`[ExamSubmission] Step C: Initiating server grading request for attempt: ${attemptId}...`);
  
  let idToken = '';
  try {
    if (auth.currentUser) {
      idToken = await auth.currentUser.getIdToken();
    }
  } catch (tErr) {
    console.warn('[ExamSubmission] Could not retrieve ID token:', tErr);
  }

  const computedDurationUsed = attemptData.startedAt 
    ? Math.max(1, Math.round((Date.now() - new Date(attemptData.startedAt).getTime()) / 1000))
    : (attemptData.durationSeconds || 60);

  let serverStatus = 0;
  let serverResult: any = null;
  let lastError: any = null;
  const MAX_RETRIES = 2; // Total 3 attempts (1 initial + 2 retries)

  for (let retryIndex = 0; retryIndex <= MAX_RETRIES; retryIndex++) {
    const isRetry = retryIndex > 0;
    if (isRetry) {
      console.log(`[ExamSubmission] Step C: Retry attempt ${retryIndex} of ${MAX_RETRIES} for attempt: ${attemptId}...`);
      await new Promise((resolve) => setTimeout(resolve, 1000 * retryIndex));
    }

    const abortController = new AbortController();
    const timeoutHandle = setTimeout(() => abortController.abort(), 20000); // 20s timeout

    try {
      const res = await fetch('/api/exams/grade', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(idToken ? { 'Authorization': `Bearer ${idToken}` } : {}),
        },
        body: JSON.stringify({
          attemptId,
          answers: savedAnswers,
          clientAttemptData: {
            ...attemptData,
            id: attemptId,
            examId: attemptData.examId,
            userId,
            startedAt: attemptData.startedAt,
            expectedEndAt: attemptData.expectedEndAt,
            examTitle: attemptData.examTitle,
            totalPoints: attemptData.totalPoints,
            questionCount: attemptData.questionCount || Object.keys(savedAnswers).length || 20,
            isRetake: attemptData.isRetake,
            durationUsed: computedDurationUsed,
            durationSeconds: computedDurationUsed,
          },
          idToken,
        }),
        signal: abortController.signal,
      });

      clearTimeout(timeoutHandle);
      serverStatus = res.status;
      serverResult = await res.json();
      console.log(`[ExamSubmission] Step C: Server grading response status: ${serverStatus}`, serverResult);

      if (serverResult && (serverResult.ok || serverResult.success)) {
        break; // Successfully graded!
      } else {
        lastError = {
          code: serverResult?.code || 'WRITE_FAILED',
          step: serverResult?.step || 'SERVER_GRADING',
          line: serverResult?.line,
          message: serverResult?.message || serverResult?.error || 'تعذّر التسليم، حاول مرة ثانية.',
        };
      }
    } catch (netErr: any) {
      clearTimeout(timeoutHandle);
      const isAbort = netErr?.name === 'AbortError' || netErr?.message?.includes('aborted');
      console.warn(`[ExamSubmission] Step C: Network ${isAbort ? 'timeout (20s)' : 'error'} on attempt ${retryIndex + 1}:`, netErr?.message);
      lastError = {
        code: isAbort ? 'TIMEOUT' : 'WRITE_FAILED',
        step: 'NETWORK_REQUEST',
        message: isAbort ? 'انتهت مهلة الاتصال بالخادم (20 ثانية).' : 'حدث خطأ في شبكة الاتصال.',
      };
    }
  }

  // If server responded with error after all retries, engage SAFETY NET:
  if (!serverResult || (!serverResult.ok && !serverResult.success)) {
    console.warn(`[ExamSubmission] Step C: Server grading failed after retries. Engaging SAFETY NET (submitted_pending)...`);
    
    try {
      const now = new Date().toISOString();
      const attemptDocRef = doc(db, 'attempts', attemptId);
      const targetExamId = attemptData.examId || inferExamIdFromAttemptId(attemptId);
      const startedAtIso = attemptData.startedAt || now;

      // Safety Net: Save attempt status as submitted_pending with student answers directly to Firestore
      await updateDoc(attemptDocRef, {
        status: 'submitted_pending',
        submittedAt: now,
        lastSavedAt: now,
        pendingReason: lastError?.message || 'Server grading deferred',
        answers: savedAnswers,
      }).catch(() => {});

      // Compute accurate provisional metrics & reviews locally when built-in keys or offline package exist
      let provisionalReviews: QuestionReview[] = [];
      const builtinBank = getBuiltInQuestionsForExam(targetExamId);
      if (builtinBank.length > 0) {
        provisionalReviews = buildReviewsFromQuestionBank(targetExamId, builtinBank, savedAnswers);
      } else {
        const offlinePkg = await getOfflinePackage(userId, targetExamId).catch(() => null);
        if (offlinePkg && offlinePkg.questions.length > 0) {
          provisionalReviews = offlinePkg.questions.map((q, idx) => {
            const rawAns = savedAnswers[q.id] ?? null;
            const studentAns = typeof rawAns === 'number' ? rawAns : null;
            const isUnanswered = studentAns === null || studentAns === undefined;
            const keyEntry = offlinePkg.answerKeys?.[q.id];
            const correctAns = keyEntry ? Number(keyEntry.correctAnswer) : 0;
            const isCorrect = !isUnanswered && studentAns === correctAns;
            const pts = q.points || 10;
            return {
              questionId: q.id,
              questionNumber: q.order || idx + 1,
              questionText: q.questionText,
              options: q.options,
              studentAnswer: studentAns,
              studentOptionId: studentAns !== null ? `opt_${studentAns}` : null,
              studentAnswerText: studentAns !== null ? q.options[studentAns] || null : null,
              correctAnswer: correctAns,
              correctOptionId: `opt_${correctAns}`,
              correctAnswerText: q.options[correctAns] || '',
              isCorrect,
              isUnanswered,
              explanation: keyEntry?.explanation || '',
              hint: keyEntry?.hint || q.hint || '',
              points: pts,
              pointsEarned: isCorrect ? pts : 0,
              source: q.source || 'أريكسون',
            };
          });
        }
      }

      const provisionalCorrect = provisionalReviews.filter((r) => r.isCorrect).length;
      const provisionalUnanswered = provisionalReviews.filter((r) => r.isUnanswered).length;
      const provisionalWrong = Math.max(0, provisionalReviews.length - provisionalCorrect - provisionalUnanswered);
      const provisionalScore =
        provisionalReviews.length > 0
          ? Math.round((provisionalCorrect / provisionalReviews.length) * 100)
          : null;

      const pendingAttempt: ExamAttempt = {
        id: attemptId,
        userId,
        examId: targetExamId,
        examTitle: attemptData.examTitle || '',
        examSubject: attemptData.examSubject || '',
        lesson: attemptData.lesson || '',
        totalPoints: attemptData.totalPoints,
        questionCount: attemptData.questionCount || provisionalReviews.length || Object.keys(savedAnswers).length,
        examVersion: attemptData.examVersion || 1,
        status: 'submitted_pending',
        isProvisional: true,
        pendingReason: lastError?.message || 'Server grading deferred',
        submittedAt: now,
        expectedEndAt: attemptData.expectedEndAt || now,
        startedAt: startedAtIso,
        score: provisionalScore,
        pointsEarned: 0,
        correctAnswers: provisionalCorrect,
        correctCount: provisionalCorrect,
        wrongAnswers: provisionalWrong,
        wrongCount: provisionalWrong,
        unanswered: provisionalUnanswered,
        unansweredCount: provisionalUnanswered,
        durationSeconds: computedDurationUsed,
        durationUsed: computedDurationUsed,
        lastSavedAt: now,
        answers: savedAnswers,
        ...(provisionalReviews.length > 0 ? { reviews: provisionalReviews } : {}),
      };

      try {
        localStorage.setItem(`arixon_attempt_${attemptId}`, JSON.stringify(pendingAttempt));
      } catch {}

      // Persist in IndexedDB pendingSubmissions so "مزامنة الآن" & auto-sync ALWAYS retry it!
      const answersMapOpt: Record<string, string> = {};
      Object.entries(savedAnswers).forEach(([qId, idx]) => {
        if (typeof idx === 'number' && idx >= 0) {
          answersMapOpt[qId] = `opt_${idx}`;
        }
      });
      await upsertPendingSubmission({
        id: attemptId,
        uid: userId,
        examId: targetExamId,
        examTitle: pendingAttempt.examTitle || '',
        examVersion: Number(attemptData.examVersion || 1),
        startedAt: startedAtIso,
        endedAt: now,
        durationSeconds: computedDurationUsed,
        answersMap: answersMapOpt,
        provisionalAttempt: pendingAttempt,
        clientAttemptData: {
          ...attemptData,
          id: attemptId,
          examId: targetExamId,
          userId,
          startedAt: startedAtIso,
          expectedEndAt: attemptData.expectedEndAt,
          examTitle: attemptData.examTitle,
          totalPoints: attemptData.totalPoints,
          questionCount: pendingAttempt.questionCount,
          isRetake: attemptData.isRetake,
          durationUsed: computedDurationUsed,
          durationSeconds: computedDurationUsed,
        },
        createdAt: now,
        retryCount: 0,
        nextRetryAt: 0,
        lastError: lastError?.message || 'تعذر الاتصال بالخادم',
      }).catch(() => {});

      console.log(`[ExamSubmission] Step C: Safety net succeeded. Attempt marked as submitted_pending and queued for sync.`);
      return pendingAttempt;
    } catch (safetyErr: any) {
      console.error(`[ExamSubmission] Step C: Safety net failed:`, safetyErr);
      const err: any = new Error(lastError?.message || 'تعذّر التسليم، حاول مرة ثانية.');
      err.code = lastError?.code || 'WRITE_FAILED';
      err.step = lastError?.step || 'SAFETY_NET_WRITE';
      err.line = lastError?.line;
      throw err;
    }
  }

  const gradedAttempt = serverResult.attempt;
  const reviews: QuestionReview[] = serverResult.reviews || [];

  // (د) Step D Diagnostic Log: Attempt status and breakdown after submission
  console.log(`[ExamSubmission] Step D: Attempt status after submission: status=${gradedAttempt.status}, score=${gradedAttempt.score}%, correct=${gradedAttempt.correctCount}, wrong=${gradedAttempt.wrongCount}, unanswered=${gradedAttempt.unansweredCount}, pointsEarned=${gradedAttempt.pointsEarned}`);

  // Best-effort client sync if server could not complete all writes (awaited briefly so profile & leaderboard refresh immediately)
  if (serverResult.requiresClientSync) {
    await (async () => {
      try {
        const attemptDocRef = doc(db, 'attempts', attemptId);
        await setDoc(attemptDocRef, {
          ...gradedAttempt,
          status: 'submitted',
          pendingReason: null,
          reviews,
        }, { merge: true });
      } catch (syncErr: any) {
        console.warn('[ExamSubmission] Client attempt sync notice:', syncErr?.message);
      }

      if (serverResult.isFirstCompletion && gradedAttempt.pointsEarned > 0) {
        try {
          const userDocRef = doc(db, 'users', userId);
          let syncedUserTotals: any = null;
          await runTransaction(db, async (transaction) => {
            const uSnap = await transaction.get(userDocRef);
            if (uSnap.exists()) {
              const uData = uSnap.data() as UserProfile & { completedExamIds?: string[] };
              const completedList = Array.isArray(uData.completedExamIds) ? uData.completedExamIds : [];
              if (completedList.includes(gradedAttempt.examId)) {
                syncedUserTotals = uData;
                return;
              }
              const todayStr = new Date().toISOString().slice(0, 10);
              const yesterdayStr = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
              const prevStreakDate = typeof (uData as any).lastStreakDate === 'string' ? (uData as any).lastStreakDate : '';
              const prevStreak = Number((uData as any).streakDays || 0);
              const nextStreakDays =
                prevStreakDate === todayStr
                  ? Math.max(1, prevStreak)
                  : prevStreakDate === yesterdayStr
                    ? prevStreak + 1
                    : 1;

              const nextTotals = {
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
              };
              syncedUserTotals = nextTotals;
              transaction.update(userDocRef, nextTotals);
            }
          });

          const pubRef = doc(db, 'publicProfiles', userId);
          const pubSnap = await getDoc(pubRef);
          const curPoints = pubSnap.exists() ? (pubSnap.data().totalPoints || 0) : 0;
          await setDoc(pubRef, {
            uid: userId,
            totalPoints: syncedUserTotals ? Number(syncedUserTotals.totalPoints || 0) : curPoints + gradedAttempt.pointsEarned,
            points: syncedUserTotals ? Number(syncedUserTotals.totalPoints || 0) : curPoints + gradedAttempt.pointsEarned,
            weeklyPoints: syncedUserTotals ? Number(syncedUserTotals.weeklyPoints || 0) : ((pubSnap.exists() ? pubSnap.data().weeklyPoints || 0 : 0) + gradedAttempt.pointsEarned),
            monthlyPoints: syncedUserTotals ? Number(syncedUserTotals.monthlyPoints || 0) : ((pubSnap.exists() ? pubSnap.data().monthlyPoints || 0 : 0) + gradedAttempt.pointsEarned),
            examsCompleted: syncedUserTotals ? Number(syncedUserTotals.examsCompleted || 0) : ((pubSnap.exists() ? (pubSnap.data().examsCompleted || 0) : 0) + 1),
            correctAnswers: syncedUserTotals ? Number(syncedUserTotals.correctAnswers || 0) : ((pubSnap.exists() ? pubSnap.data().correctAnswers || 0 : 0) + (gradedAttempt.correctCount || 0)),
            wrongAnswers: syncedUserTotals ? Number(syncedUserTotals.wrongAnswers || 0) : ((pubSnap.exists() ? pubSnap.data().wrongAnswers || 0 : 0) + (gradedAttempt.wrongCount || 0)),
            updatedAt: new Date().toISOString(),
          }, { merge: true });

          await ensureExamResultNotification({
            attemptId,
            userId,
            examId: gradedAttempt.examId,
            examTitle: gradedAttempt.examTitle || attemptData.examTitle || 'الامتحان',
            score: Number(gradedAttempt.score || 0),
            correctCount: Number(gradedAttempt.correctCount || 0),
            totalQuestions: Number(gradedAttempt.questionCount || reviews.length || 0),
            pointsAwarded: Number(gradedAttempt.pointsEarned || 0),
          });
        } catch (ptsErr: any) {
          console.warn('[ExamSubmission] Client points sync notice:', ptsErr?.message);
        }
      }
    })().catch(() => {});
  }

  // Update localStorage cache (strictly user-scoped)
  try {
    localStorage.setItem(`arixon_attempt_${attemptId}`, JSON.stringify({ ...gradedAttempt, reviews }));
    const finalExamId = gradedAttempt.examId || attemptData.examId;
    if (finalExamId && userId) {
      localStorage.setItem(`arixon_completed_${userId}_${finalExamId}`, JSON.stringify({
        attemptId,
        examId: finalExamId,
        userId,
        score: gradedAttempt.score,
        status: 'completed',
        submittedAt: gradedAttempt.submittedAt,
      }));
    }
  } catch {}

  // Also update locally cached profile points
  try {
    const cacheKey = `arixon_cached_profile_${userId}`;
    const rawProfile = localStorage.getItem(cacheKey);
    if (rawProfile && serverResult.pointsAwarded > 0) {
      const uData = JSON.parse(rawProfile);
      uData.totalPoints = (uData.totalPoints || 0) + serverResult.pointsAwarded;
      uData.weeklyPoints = (uData.weeklyPoints || 0) + serverResult.pointsAwarded;
      uData.monthlyPoints = (uData.monthlyPoints || 0) + serverResult.pointsAwarded;
      uData.examsCompleted = (uData.examsCompleted || 0) + 1;
      uData.correctAnswers = (uData.correctAnswers || 0) + gradedAttempt.correctCount;
      uData.wrongAnswers = (uData.wrongAnswers || 0) + gradedAttempt.wrongCount;
      localStorage.setItem(cacheKey, JSON.stringify(uData));
    }
  } catch {}

  // Remove any stale pending queue item once server confirms grading
  await deletePendingSubmission(attemptId).catch(() => {});
  invalidateLeaderboardCache();

  return { ...gradedAttempt, reviews } as ExamAttempt & { reviews: QuestionReview[] };
}

function inferExamIdFromAttemptId(attemptId: string): string {
  if (attemptId.startsWith('att_')) {
    const parts = attemptId.split('_');
    if (parts.length >= 4) {
      return parts.slice(2, -1).join('_');
    }
  }
  return '';
}

function getBuiltInQuestionsForExam(examId: string): Question[] {
  if (examId === ISLAMIC_EXAM_ID || examId === 'exam_islamic_tw2009_01') {
    return ISLAMIC_EXAM_QUESTIONS;
  }
  if (examId === LITERARY_EXAM_ID || examId === 'exam_arabic_tw2009_01') {
    return LITERARY_EXAM_QUESTIONS;
  }
  if (examId === FIRST_EXAM_ID || examId === 'exam_physics_tw2009_01') {
    return FIRST_EXAM_QUESTIONS;
  }
  if (examId === CHEMISTRY_EXAM_ID) {
    return CHEMISTRY_EXAM_QUESTIONS;
  }
  const litQs = getLiteraryBranchQuestionsByExam(examId);
  if (litQs.length > 0) {
    return litQs;
  }
  return [];
}

function buildReviewsFromQuestionBank(
  examId: string,
  questions: Question[],
  answers: Record<string, any>
): QuestionReview[] {
  const builtinBank = getBuiltInQuestionsForExam(examId);
  return questions.map((q, idx) => {
    const rawAns = answers[q.id] !== undefined ? answers[q.id] : answers[q.id?.toLowerCase()] ?? null;
    let studentAns: number | null = null;
    if (typeof rawAns === 'number' && Number.isFinite(rawAns)) {
      studentAns = rawAns;
    } else if (typeof rawAns === 'string') {
      const trimmed = rawAns.trim();
      if (/^opt_\d+$/i.test(trimmed)) {
        studentAns = parseInt(trimmed.replace(/^opt_/i, ''), 10);
      } else if (/^\d+$/.test(trimmed)) {
        studentAns = parseInt(trimmed, 10);
      }
    }

    const isUnanswered = studentAns === null || studentAns === undefined;
    const matchedBuiltin = builtinBank.find((bq) => bq.id === q.id || bq.order === q.order);

    // NEVER invent correctAnswer: 0 when client data stripped the answer key!
    const rawCorrect =
      typeof matchedBuiltin?.correctAnswer === 'number'
        ? matchedBuiltin.correctAnswer
        : typeof (q as any).correctAnswer === 'number'
          ? (q as any).correctAnswer
          : -1;

    const correctAns = Number(rawCorrect);
    const isCorrect = correctAns >= 0 && !isUnanswered && Number(studentAns) === correctAns;
    const pts =
      examId === LITERARY_EXAM_ID
        ? 5
        : q.points || (examId === ISLAMIC_EXAM_ID ? 1 : examId === CHEMISTRY_EXAM_ID ? 10 : 5);
    return {
      questionId: q.id,
      questionNumber: q.order || idx + 1,
      questionText: q.questionText,
      options: q.options,
      studentAnswer: studentAns,
      studentOptionId: studentAns !== null ? `opt_${studentAns}` : null,
      studentAnswerText: studentAns !== null ? q.options[studentAns] || null : null,
      correctAnswer: correctAns,
      correctOptionId: correctAns >= 0 ? `opt_${correctAns}` : 'opt_invalid',
      correctAnswerText: correctAns >= 0 ? q.options[correctAns] || '' : '',
      isCorrect,
      isUnanswered,
      explanation: matchedBuiltin?.explanation || (q as any).explanation || '',
      hint: q.hint || matchedBuiltin?.hint || '',
      points: pts,
      pointsEarned: isCorrect ? pts : 0,
      source: q.source || 'أريكسون',
    };
  });
}

/**
 * Fetch reviews for an attempt with authoritative server self-healing (Physics, Arabic 5pt, Chemistry, Yusuf, 0% bugs)
 */
export async function getAttemptReviews(attemptId: string, userId: string): Promise<QuestionReview[]> {
  try {
    let attemptData: ExamAttempt | null = null;
    try {
      const attemptDoc = await getDoc(doc(db, 'attempts', attemptId));
      if (attemptDoc.exists()) {
        attemptData = { ...(attemptDoc.data() as ExamAttempt), id: attemptDoc.id };
      }
    } catch {}

    if (!attemptData) {
      attemptData = await getAttemptById(attemptId, userId);
    }
    if (!attemptData) return [];
    if (attemptData.userId !== userId) {
      throw new Error('غير مصرح بالوصول لمراجعة هذا الامتحان.');
    }

    const savedReviews = (attemptData.reviews as QuestionReview[]) || [];

    const hasPhysicsMismatch =
      attemptData.examId !== FIRST_EXAM_ID &&
      savedReviews.some((r) => r.questionText?.includes('الزخم الخطي') || r.questionId === 'q1');
    const hasLiteraryMismatch =
      attemptData.examId !== LITERARY_EXAM_ID &&
      savedReviews.some(
        (r) =>
          r.questionId?.startsWith('lit_') ||
          r.questionText?.includes('كم الاستفهامية') ||
          r.questionText?.includes('البحر الخفيف')
      );
    const hasIslamicMismatch =
      attemptData.examId !== ISLAMIC_EXAM_ID &&
      savedReviews.some((r) => r.questionId?.startsWith('isl_') || r.questionText?.includes('القرآن الكريم والسنة'));
    const hasChemistryMismatch =
      attemptData.examId !== CHEMISTRY_EXAM_ID &&
      savedReviews.some((r) => r.questionId?.startsWith('chem_'));

    const hasCorruptChemKeys = isCorruptChemistryReviewList(attemptData.examId, savedReviews);
    const hasCorruptArabicPts = isCorruptArabicPointsReviewList(attemptData.examId, savedReviews);
    const hasCorruptPhysicsOrYusuf = isCorruptPhysicsOrYusufReviewList(attemptData.examId, savedReviews);

    if (
      savedReviews.length > 0 &&
      !hasPhysicsMismatch &&
      !hasLiteraryMismatch &&
      !hasIslamicMismatch &&
      !hasChemistryMismatch &&
      !hasCorruptChemKeys &&
      !hasCorruptArabicPts &&
      !hasCorruptPhysicsOrYusuf
    ) {
      return savedReviews;
    }

    // Fetch authoritative graded/repaired reviews from server whenever online and submitted/pending
    if (
      (attemptData.status === 'submitted' || attemptData.status === 'submitted_pending') &&
      (typeof navigator === 'undefined' || navigator.onLine)
    ) {
      const serverData = await fetchServerAttemptReview(attemptId);
      if (serverData?.reviews && serverData.reviews.length > 0) {
        return serverData.reviews;
      }
    }

    const subAnswers = await getSavedAnswersForAttempt(attemptId).catch(() => ({}));
    const answers = { ...subAnswers, ...extractAnswersMapFromAttempt(attemptData, savedReviews) };

    if (hasCorruptChemKeys && savedReviews.length > 0) {
      return repairChemistryReviewsIfNeeded(attemptData.examId, savedReviews, answers);
    }
    if (hasCorruptArabicPts && savedReviews.length > 0) {
      return repairArabicMinisterialReviewsIfNeeded(attemptData.examId, savedReviews);
    }

    const builtinBank = getBuiltInQuestionsForExam(attemptData.examId);
    const hasKnownBuiltinKeys = builtinBank.some((q) => typeof (q as any).correctAnswer === 'number');
    if (hasKnownBuiltinKeys) {
      return buildReviewsFromQuestionBank(attemptData.examId, builtinBank, answers);
    }

    return savedReviews;
  } catch (error) {
    console.error('Error fetching reviews:', error);
    return [];
  }
}

export interface ServerLeaderboardResponse {
  ok: boolean;
  period: 'weekly' | 'monthly' | 'all';
  branch: string;
  fromCache?: boolean;
  cachedUpdatedAt?: string | null;
  authoritativeEmpty?: boolean;
  entries: Array<{
    uid: string;
    displayName: string;
    username: string;
    photoURL?: string;
    branch: string;
    city: string;
    points: number;
    totalPoints: number;
    examsCompleted: number;
    streakDays: number;
    rank: number;
  }>;
  leagueCities: Array<{
    city: string;
    rank: number;
    totalPoints: number;
    studentsCount: number;
    avgPoints: number;
    topStudentName: string;
    topStudentPoints: number;
  }>;
}

const LEADERBOARD_STAFF_EMAILS = new Set([
  'omar88x99@gmail.com',
  'omarkingx99@gmail.com',
  'omarkingx98@gmail.com',
]);

const LEADERBOARD_STAFF_ROLES = new Set([
  'super_admin',
  'admin',
  'moderator',
  'content_editor',
  'community_manager',
  'support_agent',
]);

const CLIENT_LB_TTL_MS = 60_000; // 60s memory cache to prevent read amplification
const clientLbMemoryCache = new Map<string, { data: ServerLeaderboardResponse; fetchedAt: number }>();
const clientLbInFlight = new Map<string, Promise<ServerLeaderboardResponse>>();

export function invalidateLeaderboardCache() {
  clientLbMemoryCache.clear();
}

function getLbSnapshotStorageKey(period: string, branch: string): string {
  return `arixon_lb_snapshot_v1_${period}_${branch}`;
}

function readLbSnapshot(period: 'weekly' | 'monthly' | 'all', branch: string): ServerLeaderboardResponse | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(getLbSnapshotStorageKey(period, branch));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.entries) && parsed.entries.length > 0) {
      return {
        ok: true,
        period,
        branch,
        entries: parsed.entries,
        leagueCities: Array.isArray(parsed.leagueCities) ? parsed.leagueCities : [],
        fromCache: true,
        cachedUpdatedAt: parsed.updatedAt || null,
      };
    }
  } catch {}
  return null;
}

function saveLbSnapshot(period: 'weekly' | 'monthly' | 'all', branch: string, payload: ServerLeaderboardResponse): void {
  if (typeof window === 'undefined' || !payload.entries || payload.entries.length === 0) return;
  try {
    localStorage.setItem(
      getLbSnapshotStorageKey(period, branch),
      JSON.stringify({
        entries: payload.entries,
        leagueCities: payload.leagueCities || [],
        updatedAt: new Date().toISOString(),
      })
    );
  } catch {}
}

/**
 * Fetch filtered leaderboard (weekly / monthly / all) & Governorates League from server API
 * with deduplication, 60s TTL cache, bounded Firestore fallback, and persistent last-known-good snapshot.
 */
export async function fetchLeaderboardWithFilters(
  period: 'weekly' | 'monthly' | 'all' = 'all',
  branch: string = 'all',
  options?: { forceRefresh?: boolean }
): Promise<ServerLeaderboardResponse> {
  const cacheKey = `${period}:${branch}`;
  const forceRefresh = Boolean(options?.forceRefresh);

  if (!forceRefresh) {
    const mem = clientLbMemoryCache.get(cacheKey);
    if (mem && Date.now() - mem.fetchedAt < CLIENT_LB_TTL_MS && mem.data.entries.length > 0) {
      return mem.data;
    }
    const existingPromise = clientLbInFlight.get(cacheKey);
    if (existingPromise) {
      return existingPromise;
    }
  }

  const runPromise = (async (): Promise<ServerLeaderboardResponse> => {
    let apiAuthoritativeEmpty = false;
    let apiFailed = false;

    try {
      const idToken = auth.currentUser ? await auth.currentUser.getIdToken().catch(() => '') : '';
      const params = new URLSearchParams({ action: 'leaderboard', period, branch });
      const res = await fetch(`/api/exams/grade?${params.toString()}`, {
        method: 'GET',
        headers: idToken ? { Authorization: `Bearer ${idToken}` } : undefined,
      });
      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (data?.ok) {
          const entries = Array.isArray(data.entries)
            ? data.entries
            : Array.isArray(data.rankings)
              ? data.rankings
              : [];
          const leagueCities = Array.isArray(data.leagueCities)
            ? data.leagueCities
            : Array.isArray(data.league)
              ? data.league
              : [];

          if (entries.length > 0) {
            const result: ServerLeaderboardResponse = {
              ok: true,
              period,
              branch,
              entries,
              leagueCities,
              fromCache: Boolean(data.cachedFallback),
              cachedUpdatedAt: data.cachedFallback ? data.generatedAt || null : null,
            };
            clientLbMemoryCache.set(cacheKey, { data: result, fetchedAt: Date.now() });
            saveLbSnapshot(period, branch, result);
            return result;
          }

          if (data.authoritativeEmpty === true) {
            apiAuthoritativeEmpty = true;
          } else {
            apiFailed = true;
          }
        } else {
          apiFailed = true;
        }
      } else {
        apiFailed = true;
      }
    } catch (err) {
      apiFailed = true;
      console.warn('[LeaderboardService] Server API fallback triggered:', err);
    }

    // Client Firestore fallback using bounded query on publicProfiles (+ users if needed)
    let clientFirestoreFailed = false;
    try {
      const docsList: Array<{ id: string; data: any }> = [];
      try {
        const pubSnap = await getDocs(
          query(collection(db, 'publicProfiles'), orderBy('totalPoints', 'desc'), limit(150))
        );
        pubSnap.docs.forEach((d) => docsList.push({ id: d.id, data: d.data() }));
      } catch {
        try {
          const pubSnapFallback = await getDocs(query(collection(db, 'publicProfiles'), limit(150)));
          pubSnapFallback.docs.forEach((d) => docsList.push({ id: d.id, data: d.data() }));
        } catch (err2) {
          clientFirestoreFailed = true;
          console.warn('[LeaderboardService] publicProfiles fallback error:', err2);
        }
      }

      if (docsList.length === 0) {
        try {
          const usersSnap = await getDocs(query(collection(db, 'users'), orderBy('totalPoints', 'desc'), limit(150)));
          usersSnap.forEach((d) => docsList.push({ id: d.id, data: d.data() }));
          clientFirestoreFailed = false;
        } catch {
          try {
            const usersSnap2 = await getDocs(query(collection(db, 'users'), limit(150)));
            usersSnap2.forEach((d) => docsList.push({ id: d.id, data: d.data() }));
            clientFirestoreFailed = false;
          } catch (err3) {
            clientFirestoreFailed = true;
            console.warn('[LeaderboardService] users fallback error:', err3);
          }
        }
      }

      const nowMs = Date.now();
      const windowMs = period === 'weekly' ? 7 * 86400000 : period === 'monthly' ? 30 * 86400000 : Infinity;
      const bestByUsername = new Map<string, ServerLeaderboardResponse['entries'][number]>();
      const cityMap = new Map<
        string,
        { city: string; totalPoints: number; studentsCount: number; topStudentName: string; topStudentPoints: number }
      >();
      const seenUids = new Set<string>();
      const currentUid = auth.currentUser?.uid || '';

      for (const d of docsList) {
        const data = d.data || {};
        const uid = d.id;
        if (!uid || seenUids.has(uid)) continue;
        seenUids.add(uid);

        const role = String(data.role || 'student');
        const email = String(data.email || '').toLowerCase().trim();
        if (LEADERBOARD_STAFF_ROLES.has(role) || LEADERBOARD_STAFF_EMAILS.has(email) || data.accountDisabled === true) {
          continue;
        }

        const uBranch = data.branch || data.track || 'علمي';
        const totalPts = Number(data.totalPoints ?? data.points ?? 0) || 0;
        const examsCount = Number(data.examsCompleted || 0) || 0;
        const city = String(data.city || '').trim() || 'غير محدد';

        if ((branch === 'all' || uBranch === branch) && city !== 'غير محدد' && city !== 'أخرى' && (totalPts > 0 || examsCount > 0)) {
          const cur = cityMap.get(city) || {
            city,
            totalPoints: 0,
            studentsCount: 0,
            topStudentName: data.displayName || data.username || 'طالب أريكسون',
            topStudentPoints: -1,
          };
          cur.totalPoints += totalPts;
          cur.studentsCount += 1;
          if (totalPts > cur.topStudentPoints) {
            cur.topStudentPoints = totalPts;
            cur.topStudentName = data.displayName || data.username || 'طالب أريكسون';
          }
          cityMap.set(city, cur);
        }

        if (branch !== 'all' && uBranch !== branch) continue;
        if (totalPts <= 0 && examsCount <= 0) continue;

        const lastActiveRaw = data.lastActiveAt || data.updatedAt || data.createdAt || '';
        const lastActiveMs = lastActiveRaw ? new Date(lastActiveRaw).getTime() : 0;
        const withinWindow = !lastActiveRaw || (lastActiveMs > 0 && nowMs - lastActiveMs <= windowMs);

        let periodPts = totalPts;
        if (period === 'weekly') {
          const wp = data.weeklyPoints !== undefined && data.weeklyPoints !== null ? Number(data.weeklyPoints) : totalPts;
          periodPts = withinWindow ? (wp > 0 ? wp : totalPts) : 0;
        } else if (period === 'monthly') {
          const mp = data.monthlyPoints !== undefined && data.monthlyPoints !== null ? Number(data.monthlyPoints) : totalPts;
          periodPts = withinWindow ? (mp > 0 ? mp : totalPts) : 0;
        }

        const unameKey = String(data.usernameLower || data.username || uid).trim().toLowerCase();
        const entry = {
          uid,
          displayName: data.displayName || data.username || 'طالب أريكسون',
          username: data.username || 'student',
          photoURL: data.photoURL || data.avatar || '',
          branch: uBranch,
          city,
          points: periodPts,
          totalPoints: totalPts,
          examsCompleted: examsCount,
          streakDays: Number(data.streakDays || 0),
          rank: 0,
        };
        const existing = bestByUsername.get(unameKey);
        if (!existing || entry.totalPoints > existing.totalPoints || uid === currentUid) {
          bestByUsername.set(unameKey, entry);
        }
      }

      let rawEntries = Array.from(bestByUsername.values());
      if (period === 'weekly' || period === 'monthly') {
        const nonZero = rawEntries.filter((e) => e.points > 0);
        if (nonZero.length > 0) rawEntries = nonZero;
      }

      rawEntries.sort((a, b) => b.points - a.points || b.totalPoints - a.totalPoints || b.examsCompleted - a.examsCompleted);
      rawEntries = rawEntries.slice(0, 100).map((e, idx) => ({ ...e, rank: idx + 1 }));

      const leagueCities = Array.from(cityMap.values())
        .map((c) => ({
          ...c,
          rank: 0,
          avgPoints: c.studentsCount > 0 ? Math.round(c.totalPoints / c.studentsCount) : 0,
        }))
        .sort((a, b) => b.totalPoints - a.totalPoints || b.avgPoints - a.avgPoints)
        .map((c, idx) => ({ ...c, rank: idx + 1 }));

      if (rawEntries.length > 0) {
        const result: ServerLeaderboardResponse = {
          ok: true,
          period,
          branch,
          entries: rawEntries,
          leagueCities,
        };
        clientLbMemoryCache.set(cacheKey, { data: result, fetchedAt: Date.now() });
        saveLbSnapshot(period, branch, result);
        return result;
      }

      if (!clientFirestoreFailed && !apiFailed && docsList.length > 0) {
        return {
          ok: true,
          period,
          branch,
          entries: [],
          leagueCities,
          authoritativeEmpty: true,
        };
      }
    } catch (err) {
      clientFirestoreFailed = true;
      console.warn('[LeaderboardService] Client Firestore fallback error:', err);
    }

    // If API or Firestore failed (e.g. HTTP 429 quota exceeded), preserve cached snapshot instead of blanking out
    const snapshot = readLbSnapshot(period, branch);
    if (snapshot) {
      return snapshot;
    }

    // Try memory stale cache if any
    const staleMem = clientLbMemoryCache.get(cacheKey);
    if (staleMem && staleMem.data.entries.length > 0) {
      return { ...staleMem.data, fromCache: true };
    }

    return {
      ok: !apiFailed && !clientFirestoreFailed,
      period,
      branch,
      entries: [],
      leagueCities: [],
      authoritativeEmpty: apiAuthoritativeEmpty && !clientFirestoreFailed,
    };
  })().finally(() => {
    clientLbInFlight.delete(cacheKey);
  });

  if (!forceRefresh) {
    clientLbInFlight.set(cacheKey, runPromise);
  }
  return runPromise;
}

export async function fetchGovernoratesLeague(branch: string = 'all') {
  const res = await fetchLeaderboardWithFilters('all', branch);
  return Array.isArray(res?.leagueCities) ? res.leagueCities : [];
}
