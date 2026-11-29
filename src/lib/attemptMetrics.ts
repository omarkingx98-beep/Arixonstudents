import type { ExamAttempt, QuestionReview } from '../types';
import { CHEMISTRY_EXAM_ID, CHEMISTRY_EXAM_QUESTIONS } from '../data/chemistryQuantumExamData';
import { LITERARY_BRANCH_EXAMS } from '../data/literaryBranchExamsData';

const TEN_QUESTION_EXAM_IDS = new Set([
  CHEMISTRY_EXAM_ID,
  ...LITERARY_BRANCH_EXAMS.map((e) => e.id),
]);

export interface NormalizedAttemptMetrics {
  score: number;
  correctCount: number;
  wrongCount: number;
  unansweredCount: number;
  totalQuestions: number;
  pointsEarned: number;
  officialPointsEarned: number;
  totalMarks: number;
  earnedMarks: number;
  durationSeconds: number;
  isProvisional: boolean;
  answerCount: number;
  hasAnswersOrReviews: boolean;
  needsSyncOrRepair: boolean;
}

export function extractAnswersMapFromAttempt(
  attempt: Partial<ExamAttempt> | null | undefined,
  reviewsOverride?: QuestionReview[] | null
): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  if (!attempt && (!reviewsOverride || reviewsOverride.length === 0)) {
    return out;
  }

  const rawAnswers = (attempt as any)?.answers;
  if (rawAnswers && typeof rawAnswers === 'object') {
    for (const [qId, val] of Object.entries(rawAnswers)) {
      if (val === null || val === undefined) continue;
      if (typeof val === 'number' && Number.isFinite(val)) {
        out[qId] = val;
      } else if (typeof val === 'string') {
        const trimmed = val.trim();
        if (/^opt_\d+$/i.test(trimmed)) {
          out[qId] = parseInt(trimmed.replace(/^opt_/i, ''), 10);
        } else if (/^\d+$/.test(trimmed)) {
          out[qId] = parseInt(trimmed, 10);
        }
      }
    }
  }

  const reviews =
    reviewsOverride && reviewsOverride.length > 0
      ? reviewsOverride
      : ((attempt as any)?.reviews as QuestionReview[] | undefined) || [];

  for (const r of reviews) {
    if (!r || !r.questionId) continue;
    if (out[r.questionId] !== undefined && out[r.questionId] !== null) continue;
    if (typeof r.studentAnswer === 'number' && Number.isFinite(r.studentAnswer)) {
      out[r.questionId] = r.studentAnswer;
    } else if (typeof r.studentOptionId === 'string' && /^opt_\d+$/i.test(r.studentOptionId)) {
      out[r.questionId] = parseInt(r.studentOptionId.replace(/^opt_/i, ''), 10);
    }
  }

  return out;
}

export function isCorruptChemistryReviewList(
  examId: string | undefined,
  reviews: QuestionReview[] | null | undefined
): boolean {
  if (examId !== CHEMISTRY_EXAM_ID || !Array.isArray(reviews) || reviews.length === 0) {
    return false;
  }
  const canonicalById = new Map(CHEMISTRY_EXAM_QUESTIONS.map((q) => [q.id, q]));
  for (const r of reviews) {
    const canon = canonicalById.get(r.questionId);
    if (canon && canon.correctAnswer !== undefined && Number(r.correctAnswer) !== Number(canon.correctAnswer)) {
      return true;
    }
  }
  return false;
}

export function repairChemistryReviewsIfNeeded(
  examId: string | undefined,
  reviews: QuestionReview[] | null | undefined,
  answersFallback?: Record<string, any> | null
): QuestionReview[] {
  if (!Array.isArray(reviews) || reviews.length === 0) return [];
  if (examId !== CHEMISTRY_EXAM_ID) return reviews;
  if (!isCorruptChemistryReviewList(examId, reviews)) return reviews;

  const canonicalById = new Map(CHEMISTRY_EXAM_QUESTIONS.map((q) => [q.id, q]));
  return reviews.map((r, idx) => {
    const canon = canonicalById.get(r.questionId) || CHEMISTRY_EXAM_QUESTIONS[idx];
    if (!canon) return r;

    const rawAns =
      r.studentAnswer !== null && r.studentAnswer !== undefined
        ? r.studentAnswer
        : answersFallback?.[canon.id] ?? null;

    let studentIdx: number | null = null;
    if (typeof rawAns === 'number' && Number.isFinite(rawAns) && rawAns >= 0 && rawAns < canon.options.length) {
      studentIdx = rawAns;
    } else if (typeof rawAns === 'string') {
      const trimmed = rawAns.trim();
      if (/^opt_\d+$/i.test(trimmed)) {
        studentIdx = parseInt(trimmed.replace(/^opt_/i, ''), 10);
      } else if (/^\d+$/.test(trimmed)) {
        studentIdx = parseInt(trimmed, 10);
      }
    }

    const correctIdx = Number(canon.correctAnswer ?? 0);
    const isUnanswered = studentIdx === null || studentIdx < 0 || studentIdx >= canon.options.length;
    const isCorrect = !isUnanswered && studentIdx === correctIdx;
    const pts = canon.points || 10;

    return {
      ...r,
      questionId: canon.id,
      questionNumber: canon.order || idx + 1,
      questionText: canon.questionText,
      options: canon.options,
      studentAnswer: studentIdx,
      studentOptionId: studentIdx !== null ? `opt_${studentIdx}` : null,
      studentAnswerText: studentIdx !== null ? canon.options[studentIdx] : null,
      correctAnswer: correctIdx,
      correctOptionId: `opt_${correctIdx}`,
      correctAnswerText: canon.options[correctIdx] || '',
      isCorrect,
      isUnanswered,
      explanation: canon.explanation || r.explanation || '',
      hint: canon.hint || r.hint || '',
      points: pts,
      pointsEarned: isCorrect ? pts : 0,
      source: canon.source || r.source || 'أريكسون',
    };
  });
}

export function normalizeAttemptMetrics(
  attempt: Partial<ExamAttempt> | null | undefined,
  reviewsOverride?: QuestionReview[] | null
): NormalizedAttemptMetrics {
  const safeAttempt = (attempt || {}) as Partial<ExamAttempt> & Record<string, any>;
  const rawReviews: QuestionReview[] =
    reviewsOverride && reviewsOverride.length > 0
      ? reviewsOverride
      : Array.isArray(safeAttempt.reviews)
        ? safeAttempt.reviews
        : [];

  const answersMap = extractAnswersMapFromAttempt(safeAttempt, rawReviews);
  const reviews = repairChemistryReviewsIfNeeded(safeAttempt.examId, rawReviews, answersMap);
  const chemistryWasRepaired = isCorruptChemistryReviewList(safeAttempt.examId, rawReviews);

  const isProvisional = Boolean(
    safeAttempt.isProvisional ||
      safeAttempt.status === 'submitted_pending' ||
      (typeof safeAttempt.id === 'string' &&
        safeAttempt.id.startsWith('offline_') &&
        safeAttempt.status !== 'submitted')
  );

  const answerCount = Object.values(answersMap).filter((v) => v !== null && v !== undefined).length;
  const hasReviews = reviews.length > 0;

  let correctCount = Number(safeAttempt.correctCount ?? safeAttempt.correctAnswers ?? 0) || 0;
  let wrongCount = Number(safeAttempt.wrongCount ?? safeAttempt.wrongAnswers ?? 0) || 0;
  let unansweredCount = Number(safeAttempt.unansweredCount ?? safeAttempt.unanswered ?? 0) || 0;

  let totalQuestions =
    Number(safeAttempt.questionCount || 0) ||
    (hasReviews ? reviews.length : 0) ||
    (correctCount + wrongCount + unansweredCount > 0 ? correctCount + wrongCount + unansweredCount : 0) ||
    (safeAttempt.examId && TEN_QUESTION_EXAM_IDS.has(safeAttempt.examId) ? 10 : 20);

  let pointsFromReviews = 0;

  if (hasReviews) {
    correctCount = reviews.filter((r) => Boolean(r.isCorrect)).length;
    unansweredCount = reviews.filter(
      (r) => Boolean(r.isUnanswered) || r.studentAnswer === null || r.studentAnswer === undefined
    ).length;
    wrongCount = Math.max(0, reviews.length - correctCount - unansweredCount);
    totalQuestions = reviews.length;
    const defaultQPoints =
      safeAttempt.totalPoints && totalQuestions > 0
        ? Math.max(1, Math.round(safeAttempt.totalPoints / totalQuestions))
        : 5;
    pointsFromReviews = reviews.reduce(
      (sum, r) => sum + (r.isCorrect ? Number(r.points || defaultQPoints) : 0),
      0
    );
  } else if (safeAttempt.status === 'submitted_pending' && answerCount > 0 && correctCount + wrongCount === 0) {
    // Answers exist locally/in Firestore, pending server grading breakdown
    unansweredCount = Math.max(0, totalQuestions - answerCount);
  }

  const rawScore = safeAttempt.score;
  let score =
    totalQuestions > 0 && (hasReviews || correctCount > 0)
      ? Math.min(100, Math.round((correctCount / totalQuestions) * 100))
      : typeof rawScore === 'number' && Number.isFinite(rawScore)
        ? Math.min(100, Math.max(0, Math.round(rawScore)))
        : 0;

  if (rawScore !== null && rawScore !== undefined && Number(rawScore) === 0 && correctCount > 0 && totalQuestions > 0) {
    score = Math.min(100, Math.round((correctCount / totalQuestions) * 100));
  }

  const totalMarks =
    Number(safeAttempt.totalPoints || 0) ||
    (hasReviews
      ? reviews.reduce((sum, r) => sum + Number(r.points || 5), 0)
      : totalQuestions * 5);

  const earnedMarks =
    totalMarks === totalQuestions
      ? correctCount
      : hasReviews
        ? pointsFromReviews
        : Math.round((score / 100) * totalMarks);

  const storedPointsEarned = Number(safeAttempt.pointsEarned ?? 0) || 0;
  const officialPointsEarned = isProvisional
    ? 0
    : storedPointsEarned > 0
      ? storedPointsEarned
      : safeAttempt.isRetake
        ? 0
        : earnedMarks;

  const pointsEarned = isProvisional ? earnedMarks : officialPointsEarned;

  let durationSeconds = Number(safeAttempt.durationUsed ?? safeAttempt.durationSeconds ?? 0) || 0;
  if (durationSeconds <= 0 && safeAttempt.startedAt) {
    const startMs = new Date(safeAttempt.startedAt).getTime();
    const endMs = safeAttempt.submittedAt ? new Date(safeAttempt.submittedAt).getTime() : Date.now();
    if (!Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs > startMs) {
      durationSeconds = Math.max(1, Math.round((endMs - startMs) / 1000));
    }
  }

  const hasAnswersOrReviews = answerCount > 0 || hasReviews;
  const storedScoreNum = typeof rawScore === 'number' ? rawScore : null;
  const needsSyncOrRepair = Boolean(
    isProvisional ||
      chemistryWasRepaired ||
      ((storedScoreNum === null || storedScoreNum === 0) && hasAnswersOrReviews && (correctCount > 0 || answerCount > 0)) ||
      (safeAttempt.status === 'submitted' && !hasReviews && answerCount > 0)
  );

  return {
    score,
    correctCount,
    wrongCount,
    unansweredCount,
    totalQuestions,
    pointsEarned,
    officialPointsEarned,
    totalMarks,
    earnedMarks,
    durationSeconds,
    isProvisional,
    answerCount,
    hasAnswersOrReviews,
    needsSyncOrRepair,
  };
}
