import { collection, doc, getDocs, query, setDoc, updateDoc, where } from 'firebase/firestore';
import { auth, db, sanitizeFirestoreData } from './firebase';
import type { Challenge, DuelChallenge, UserProfile } from '../types';

export interface AchievementBadge {
  id: string;
  titleAr: string;
  titleEn: string;
  descriptionAr: string;
  tier: 'bronze' | 'silver' | 'gold' | 'platinum';
  unlocked: boolean;
  progress: number;
  target: number;
}

export async function fetchActiveChallenges(): Promise<Challenge[]> {
  try {
    const snap = await getDocs(collection(db, 'challenges'));
    const list: Challenge[] = [];
    snap.forEach((d) => {
      const item = { ...(d.data() as Challenge), id: d.id };
      if (item.status !== 'archived') list.push(item);
    });
    if (list.length > 0) return list;
  } catch {}

  const now = new Date();
  const nextWeek = new Date(now.getTime() + 7 * 86400000);
  const nextMonth = new Date(now.getTime() + 30 * 86400000);

  return [
    {
      id: 'challenge_weekly_sprint',
      title: 'تحدي الماراثون الأسبوعي',
      description: 'أكمل امتحانين رسميين هذا الأسبوع بدقة تتجاوز 80% لتصدر لوحة الصدارة.',
      subject: 'all',
      startAt: now.toISOString(),
      endAt: nextWeek.toISOString(),
      points: 100,
      examIds: [],
      status: 'active',
      createdBy: 'system',
      createdAt: now.toISOString(),
    },
    {
      id: 'challenge_accuracy_master',
      title: 'بطل الدقة التوجيهي 2009',
      description: 'حافظ على دقة إجابات ≥ 90% عبر امتحاناتك لتحصل على وسام النخبة.',
      subject: 'all',
      startAt: now.toISOString(),
      endAt: nextMonth.toISOString(),
      points: 150,
      examIds: [],
      status: 'active',
      createdBy: 'system',
      createdAt: now.toISOString(),
    },
    {
      id: 'challenge_daily_streak_7',
      title: 'سلسلة الالتزام 7 أيام',
      description: 'داوم على حل الامتحانات أو مراجعة أخطائك 7 أيام متتالية دون انقطاع.',
      subject: 'all',
      startAt: now.toISOString(),
      endAt: nextMonth.toISOString(),
      points: 75,
      examIds: [],
      status: 'active',
      createdBy: 'system',
      createdAt: now.toISOString(),
    },
  ];
}

export async function fetchMyDuels(userId: string): Promise<DuelChallenge[]> {
  try {
    const duelsRef = collection(db, 'duels');
    const [asChallenger, asOpponent] = await Promise.all([
      getDocs(query(duelsRef, where('challengerId', '==', userId))),
      getDocs(query(duelsRef, where('opponentId', '==', userId))),
    ]);
    const map = new Map<string, DuelChallenge>();
    asChallenger.forEach((d) => map.set(d.id, { ...(d.data() as DuelChallenge), id: d.id }));
    asOpponent.forEach((d) => map.set(d.id, { ...(d.data() as DuelChallenge), id: d.id }));
    return Array.from(map.values()).sort(
      (a, b) => new Date(b.updatedAt || b.createdAt).getTime() - new Date(a.updatedAt || a.createdAt).getTime()
    );
  } catch (err) {
    console.warn('[duelService] fetchMyDuels error:', err);
    return [];
  }
}

export async function createDuel(params: {
  challengerId: string;
  challengerName: string;
  opponentId: string;
  opponentName: string;
  examId: string;
  examTitle: string;
  challengerScore?: number | null;
}): Promise<DuelChallenge> {
  try {
    const idToken = auth.currentUser ? await auth.currentUser.getIdToken().catch(() => '') : '';
    const res = await fetch('/api/exams/grade?action=duel', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
      },
      body: JSON.stringify({
        operation: 'create',
        ...params,
      }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data?.ok && data.duel) return data.duel as DuelChallenge;
    }
  } catch {}

  const now = new Date().toISOString();
  const id = `duel_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const duel: DuelChallenge = {
    id,
    challengerId: params.challengerId,
    challengerName: params.challengerName,
    opponentId: params.opponentId,
    opponentName: params.opponentName,
    examId: params.examId,
    examTitle: params.examTitle,
    status: 'pending',
    challengerScore: params.challengerScore ?? null,
    opponentScore: null,
    winnerId: null,
    createdAt: now,
    updatedAt: now,
  };
  await setDoc(doc(db, 'duels', id), sanitizeFirestoreData(duel));
  return duel;
}

export async function respondToDuel(
  duelId: string,
  operation: 'accept' | 'decline'
): Promise<DuelChallenge | null> {
  try {
    const idToken = auth.currentUser ? await auth.currentUser.getIdToken().catch(() => '') : '';
    const res = await fetch('/api/exams/grade?action=duel', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
      },
      body: JSON.stringify({ operation, duelId }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data?.ok && data.duel) return data.duel as DuelChallenge;
    }
  } catch {}

  const status = operation === 'accept' ? 'active' : 'declined';
  await updateDoc(doc(db, 'duels', duelId), {
    status,
    updatedAt: new Date().toISOString(),
  });
  return null;
}

export async function submitDuelScore(duelId: string, score: number): Promise<DuelChallenge | null> {
  try {
    const idToken = auth.currentUser ? await auth.currentUser.getIdToken().catch(() => '') : '';
    const res = await fetch('/api/exams/grade?action=duel', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
      },
      body: JSON.stringify({ operation: 'submit_score', duelId, score }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data?.ok && data.duel) return data.duel as DuelChallenge;
    }
  } catch {}
  return null;
}

export function computeUserBadges(
  profile: UserProfile | null,
  duelsWon: number = 0
): AchievementBadge[] {
  const exams = Number(profile?.examsCompleted || 0);
  const points = Number(profile?.totalPoints || 0);
  const correct = Number(profile?.correctAnswers || 0);
  const wrong = Number(profile?.wrongAnswers || 0);
  const totalQ = correct + wrong;
  const accuracy = totalQ > 0 ? Math.round((correct / totalQ) * 100) : 0;
  const streak = Number(profile?.streakDays || 0);

  return [
    {
      id: 'badge_first_exam',
      titleAr: 'الانطلاقة الأولى',
      titleEn: 'First Step',
      descriptionAr: 'أكمل أول امتحان رسمي على المنصة.',
      tier: 'bronze',
      unlocked: exams >= 1,
      progress: Math.min(exams, 1),
      target: 1,
    },
    {
      id: 'badge_five_exams',
      titleAr: 'المثابر التوجيهي',
      titleEn: 'Persistent Scholar',
      descriptionAr: 'أتمم 5 امتحانات رسمية بنجاح.',
      tier: 'silver',
      unlocked: exams >= 5,
      progress: Math.min(exams, 5),
      target: 5,
    },
    {
      id: 'badge_points_300',
      titleAr: 'نادي الـ 300 نقطة',
      titleEn: '300 Points Club',
      descriptionAr: 'اجمع 300 نقطة رسمية من الامتحانات.',
      tier: 'silver',
      unlocked: points >= 300,
      progress: Math.min(points, 300),
      target: 300,
    },
    {
      id: 'badge_accuracy_90',
      titleAr: 'قنّاص الدقة',
      titleEn: 'Precision Master',
      descriptionAr: 'حافظ على دقة ≥ 90% بعد حل 20 سؤالاً على الأقل.',
      tier: 'gold',
      unlocked: totalQ >= 20 && accuracy >= 90,
      progress: totalQ >= 20 ? Math.min(accuracy, 90) : Math.min(totalQ, 20),
      target: totalQ >= 20 ? 90 : 20,
    },
    {
      id: 'badge_streak_7',
      titleAr: 'شعلة الالتزام',
      titleEn: '7-Day Streak',
      descriptionAr: 'حقّق سلسلة نشاط متواصلة لـ 7 أيام.',
      tier: 'gold',
      unlocked: streak >= 7,
      progress: Math.min(streak, 7),
      target: 7,
    },
    {
      id: 'badge_duel_winner',
      titleAr: 'بطل المنافسات',
      titleEn: 'Duel Champion',
      descriptionAr: 'فُز في تحدّي 1 ضد 1 أمام زميلك.',
      tier: 'platinum',
      unlocked: duelsWon >= 1,
      progress: Math.min(duelsWon, 1),
      target: 1,
    },
  ];
}
