import { getAdminFirestore } from './examGrader.js';
import { getRestCollection, getRestDoc, patchRestDoc, queryRestByField } from './firestoreRest.js';
import type { VerifiedAuthUser } from './authVerify.js';

function normalizeCity(raw?: string | null): string {
  const c = String(raw || '').trim();
  if (!c) return 'غير محدد';
  return c;
}

function normalizeBranch(branch?: string | null): 'علمي' | 'أدبي' | 'other' {
  const b = String(branch || '').trim();
  if (b === 'أدبي' || b.toLowerCase() === 'literary') return 'أدبي';
  if (b === 'علمي' || b.toLowerCase() === 'scientific') return 'علمي';
  return 'other';
}

function isStaffOrHidden(u: Record<string, any>): boolean {
  const role = String(u.role || 'student');
  if (['super_admin', 'admin', 'moderator', 'content_editor', 'community_manager', 'support_agent'].includes(role)) {
    return true;
  }
  const email = String(u.email || '').toLowerCase().trim();
  if (['omar88x99@gmail.com', 'omarkingx99@gmail.com', 'omarkingx98@gmail.com'].includes(email)) {
    return true;
  }
  if (u.accountDisabled === true) return true;
  return false;
}

export async function handleLeaderboardRequest(params: {
  period?: string;
  branch?: string;
  authUser: VerifiedAuthUser | null;
  idToken?: string;
}) {
  const period = (params.period === 'weekly' || params.period === 'monthly' ? params.period : 'all') as
    | 'all'
    | 'weekly'
    | 'monthly';
  const normalizedBranchParam = normalizeBranch(params.branch);
  const branchFilter = normalizedBranchParam !== 'other' ? normalizedBranchParam : 'all';

  if (!params.authUser?.uid) {
    return { status: 401, body: { ok: false, message: 'يرجى تسجيل الدخول.' } };
  }

  const { db, hasServiceAccount } = getAdminFirestore();

  let userDocs: Array<{ id: string; data: Record<string, any> }> = [];
  let attemptDocs: Array<{ id: string; data: Record<string, any> }> = [];
  let attemptsQueryAuthoritative = false;

  if (hasServiceAccount && db) {
    try {
      const [uSnap, aSnap] = await Promise.all([
        db.collection('users').limit(400).get(),
        period === 'all'
          ? Promise.resolve(null)
          : db.collection('attempts').where('status', '==', 'submitted').limit(1000).get().catch(() => null),
      ]);
      userDocs = uSnap.docs.map((d) => ({ id: d.id, data: d.data() }));
      if (aSnap) {
        attemptDocs = aSnap.docs.map((d) => ({ id: d.id, data: d.data() }));
        attemptsQueryAuthoritative = aSnap.size < 1000;
      }
    } catch (err: any) {
      console.warn('[LeaderboardLeague] SA fetch failed:', err?.message);
    }
  }

  if (userDocs.length === 0 && params.idToken) {
    userDocs = await getRestCollection('users', params.idToken).catch(() => []);
    if (userDocs.length === 0) {
      userDocs = await getRestCollection('publicProfiles', params.idToken).catch(() => []);
    }
  }

  if (period !== 'all' && attemptDocs.length === 0 && params.idToken) {
    attemptDocs = await getRestCollection('attempts', params.idToken).catch(() => []);
    if (attemptDocs.length === 0) {
      attemptDocs = await queryRestByField('attempts', 'userId', params.authUser.uid, params.idToken, 100).catch(
        () => []
      );
    }
  }

  const nowMs = Date.now();
  const windowMs = period === 'weekly' ? 7 * 86400000 : period === 'monthly' ? 30 * 86400000 : Infinity;

  // Aggregate period points from submitted attempts in window when period != 'all'
  const periodPointsByUid = new Map<string, number>();
  const periodExamsByUid = new Map<string, Set<string>>();
  if (period !== 'all' && attemptDocs.length > 0) {
    for (const a of attemptDocs) {
      const d = a.data;
      if (d.status !== 'submitted' || !d.userId) continue;
      const tsStr = d.submittedAt || d.startedAt;
      const ts = tsStr ? new Date(tsStr).getTime() : 0;
      if (!ts || nowMs - ts > windowMs) continue;
      const uid = String(d.userId);
      const pts = Number(d.pointsEarned || 0);
      periodPointsByUid.set(uid, (periodPointsByUid.get(uid) || 0) + pts);
      if (d.examId) {
        const s = periodExamsByUid.get(uid) || new Set<string>();
        s.add(String(d.examId));
        periodExamsByUid.set(uid, s);
      }
    }
  }

  // Deduplicate by uid and normalized username
  const seenUids = new Set<string>();
  const bestByUsername = new Map<string, any>();
  const cityStats = new Map<
    string,
    { city: string; totalPoints: number; studentsCount: number; topStudentName: string; topStudentPoints: number }
  >();

  for (const row of userDocs) {
    const u = row.data;
    const uid = row.id || String(u.uid || '');
    if (!uid || seenUids.has(uid) || isStaffOrHidden(u)) continue;
    seenUids.add(uid);

    const uBranch = normalizeBranch(u.branch);
    const totalPts = Number(u.totalPoints ?? u.points ?? 0);
    const city = normalizeCity(u.city);

    // Build Governorate League across all active students matching optional branch filter
    if (branchFilter === 'all' || uBranch === branchFilter) {
      if (city !== 'غير محدد') {
        const cur = cityStats.get(city) || {
          city,
          totalPoints: 0,
          studentsCount: 0,
          topStudentName: '',
          topStudentPoints: -1,
        };
        cur.totalPoints += totalPts;
        cur.studentsCount += 1;
        if (totalPts > cur.topStudentPoints) {
          cur.topStudentPoints = totalPts;
          cur.topStudentName = u.displayName || u.username || 'طالب';
        }
        cityStats.set(city, cur);
      }
    }

    if (branchFilter !== 'all' && uBranch !== branchFilter) continue;

    const lastActiveRaw = u.lastActiveAt || u.updatedAt || u.createdAt || '';
    const lastActiveMs = lastActiveRaw ? new Date(lastActiveRaw).getTime() : 0;
    const isWithinWindow = lastActiveMs > 0 && nowMs - lastActiveMs <= windowMs;

    let points = totalPts;
    if (period === 'weekly') {
      if (periodPointsByUid.has(uid)) {
        points = periodPointsByUid.get(uid) || 0;
      } else if (attemptsQueryAuthoritative) {
        points = 0;
      } else {
        points = isWithinWindow ? Number(u.weeklyPoints ?? totalPts) : 0;
      }
    } else if (period === 'monthly') {
      if (periodPointsByUid.has(uid)) {
        points = periodPointsByUid.get(uid) || 0;
      } else if (attemptsQueryAuthoritative) {
        points = 0;
      } else {
        points = isWithinWindow ? Number(u.monthlyPoints ?? totalPts) : 0;
      }
    }

    const unameKey = String(u.username || uid).trim().toLowerCase();
    const entry = {
      uid,
      username: u.username || `user_${uid.slice(0, 6)}`,
      displayName: u.displayName || u.username || 'طالب توجيهي',
      photoURL: u.photoURL || '',
      branch: uBranch === 'other' ? 'علمي' : uBranch,
      city,
      points,
      totalPoints: totalPts,
      examsCompleted:
        period === 'all'
          ? Number(u.examsCompleted || 0)
          : periodExamsByUid.get(uid)?.size ?? (isWithinWindow ? Number(u.examsCompleted || 0) : 0),
      streakDays: Number(u.streakDays || 0),
      isCurrentUser: uid === params.authUser.uid,
    };

    const existing = bestByUsername.get(unameKey);
    if (!existing || entry.totalPoints > existing.totalPoints || entry.isCurrentUser) {
      bestByUsername.set(unameKey, entry);
    }
  }

  const rankings = Array.from(bestByUsername.values())
    .sort((a, b) => b.points - a.points || b.totalPoints - a.totalPoints || b.examsCompleted - a.examsCompleted)
    .slice(0, 100)
    .map((item, idx) => ({ ...item, rank: idx + 1 }));

  const league = Array.from(cityStats.values())
    .map((c) => ({
      ...c,
      avgPoints: c.studentsCount > 0 ? Math.round(c.totalPoints / c.studentsCount) : 0,
    }))
    .sort((a, b) => b.totalPoints - a.totalPoints || b.avgPoints - a.avgPoints)
    .map((c, idx) => ({ ...c, rank: idx + 1 }));

  return {
    status: 200,
    body: {
      ok: true,
      period,
      branch: branchFilter,
      rankings,
      entries: rankings,
      league,
      leagueCities: league,
      generatedAt: new Date().toISOString(),
    },
  };
}

export async function handleDuelAction(params: {
  subAction: string;
  duelId?: string;
  opponentUid?: string;
  opponentName?: string;
  examId?: string;
  examTitle?: string;
  score?: number;
  authUser: VerifiedAuthUser | null;
  idToken?: string;
}) {
  if (!params.authUser?.uid) {
    return { status: 401, body: { ok: false, message: 'يرجى تسجيل الدخول.' } };
  }

  const uid = params.authUser.uid;
  const { db, hasServiceAccount } = getAdminFirestore();
  const nowIso = new Date().toISOString();

  if (params.subAction === 'create') {
    const { opponentUid, opponentName, examId, examTitle } = params;
    if (!opponentUid || !examId || opponentUid === uid) {
      return { status: 400, body: { ok: false, message: 'بيانات التحدي غير مكتملة.' } };
    }
    const duelId = `duel_${Date.now()}_${uid.slice(0, 5)}`;
    let challengerName = params.authUser.email?.split('@')[0] || 'طالب';
    try {
      const uDoc = hasServiceAccount && db
        ? (await db.collection('users').doc(uid).get()).data()
        : params.idToken
          ? await getRestDoc(`users/${uid}`, params.idToken)
          : null;
      if (uDoc?.displayName) challengerName = uDoc.displayName;
    } catch {}

    const payload = {
      id: duelId,
      challengerId: uid,
      challengerName,
      opponentId: opponentUid,
      opponentName: opponentName || 'منافس',
      examId,
      examTitle: examTitle || 'امتحان تحدي',
      status: 'pending',
      challengerScore: null,
      opponentScore: null,
      winnerId: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    if (hasServiceAccount && db) {
      await db.collection('duels').doc(duelId).set(payload);
    } else if (params.idToken) {
      await patchRestDoc(`duels/${duelId}`, payload, params.idToken);
    }
    return { status: 200, body: { ok: true, duel: payload } };
  }

  if (!params.duelId) {
    return { status: 400, body: { ok: false, message: 'معرف التحدي مطلوب.' } };
  }

  let duel: any = null;
  if (hasServiceAccount && db) {
    const snap = await db.collection('duels').doc(params.duelId).get();
    if (snap.exists) duel = snap.data();
  } else if (params.idToken) {
    duel = await getRestDoc(`duels/${params.duelId}`, params.idToken);
  }

  if (!duel) {
    return { status: 404, body: { ok: false, message: 'التحدي غير موجود.' } };
  }
  if (duel.challengerId !== uid && duel.opponentId !== uid) {
    return { status: 403, body: { ok: false, message: 'غير مصرح لك بتعديل هذا التحدي.' } };
  }

  const patch: Record<string, any> = { updatedAt: nowIso };
  if (params.subAction === 'accept' && duel.opponentId === uid) {
    patch.status = 'active';
  } else if (params.subAction === 'decline') {
    patch.status = 'declined';
  } else if (params.subAction === 'submit_score') {
    const sc = Math.max(0, Math.min(100, Number(params.score ?? 0)));
    if (duel.challengerId === uid) {
      patch.challengerScore = sc;
    } else {
      patch.opponentScore = sc;
    }
    const cScore = duel.challengerId === uid ? sc : duel.challengerScore;
    const oScore = duel.opponentId === uid ? sc : duel.opponentScore;
    if (typeof cScore === 'number' && typeof oScore === 'number') {
      patch.status = 'completed';
      patch.winnerId = cScore > oScore ? duel.challengerId : oScore > cScore ? duel.opponentId : 'draw';
    } else {
      patch.status = 'active';
    }
  }

  if (hasServiceAccount && db) {
    await db.collection('duels').doc(params.duelId).set(patch, { merge: true });
  } else if (params.idToken) {
    await patchRestDoc(`duels/${params.duelId}`, patch, params.idToken);
  }

  return { status: 200, body: { ok: true, duel: { ...duel, ...patch } } };
}
