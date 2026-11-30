import { getAdminFirestore } from './examGrader.js';
import { getRestCollectionStatus, getRestDoc, patchRestDoc } from './firestoreRest.js';
import type { VerifiedAuthUser } from './authVerify.js';

type DocRow = { id: string; data: Record<string, any> };

const SERVER_LEADERBOARD_CACHE_TTL_MS = 120_000; // 2 minutes fresh cache across all tabs/users

interface LeaderboardBaseCache {
  docs: DocRow[];
  fetchedAt: number;
}

let cachedUserBase: LeaderboardBaseCache | null = null;
let inFlightUserBasePromise: Promise<{ docs: DocRow[]; ok: boolean; quotaExceeded: boolean; fromCache: boolean }> | null = null;

export function invalidateServerLeaderboardCache() {
  cachedUserBase = null;
}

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

function isQuotaError(err: any): boolean {
  const msg = String(err?.message || err || '').toLowerCase();
  const code = String(err?.code || '').toLowerCase();
  return (
    code === '8' ||
    code.includes('resource-exhausted') ||
    msg.includes('resource_exhausted') ||
    msg.includes('quota') ||
    msg.includes('429')
  );
}

async function loadBaseStudentDocs(idToken?: string): Promise<{
  docs: DocRow[];
  ok: boolean;
  quotaExceeded: boolean;
  fromCache: boolean;
}> {
  const now = Date.now();
  if (cachedUserBase && cachedUserBase.docs.length > 0 && now - cachedUserBase.fetchedAt < SERVER_LEADERBOARD_CACHE_TTL_MS) {
    return { docs: cachedUserBase.docs, ok: true, quotaExceeded: false, fromCache: true };
  }

  if (inFlightUserBasePromise) {
    return inFlightUserBasePromise;
  }

  inFlightUserBasePromise = (async () => {
    const { db, hasServiceAccount } = getAdminFirestore();
    let userDocs: DocRow[] = [];
    let quotaHit = false;
    let fetchSucceeded = false;

    if (hasServiceAccount && db) {
      try {
        // Read top students ordered by totalPoints (automatic single-field index, max 250 reads, cached 2m)
        const uSnap = await db.collection('users').orderBy('totalPoints', 'desc').limit(250).get();
        userDocs = uSnap.docs.map((d) => ({ id: d.id, data: d.data() }));
        fetchSucceeded = true;
      } catch (err: any) {
        if (isQuotaError(err)) quotaHit = true;
        console.warn('[LeaderboardLeague] SA ordered fetch failed:', err?.message);
        try {
          const fallbackSnap = await db.collection('users').limit(250).get();
          userDocs = fallbackSnap.docs.map((d) => ({ id: d.id, data: d.data() }));
          fetchSucceeded = true;
        } catch (err2: any) {
          if (isQuotaError(err2)) quotaHit = true;
          console.warn('[LeaderboardLeague] SA fallback fetch failed:', err2?.message);
        }
      }
    }

    // Also try publicProfiles via Admin SDK if users returned empty (not failed) or unavailable
    if (userDocs.length === 0 && hasServiceAccount && db && !quotaHit) {
      try {
        const pSnap = await db.collection('publicProfiles').limit(250).get();
        if (!pSnap.empty) {
          userDocs = pSnap.docs.map((d) => ({ id: d.id, data: d.data() }));
          fetchSucceeded = true;
        }
      } catch (err: any) {
        if (isQuotaError(err)) quotaHit = true;
      }
    }

    // REST API fallback (max 1 page of 250 docs so we never waste quota)
    if (userDocs.length === 0 && idToken) {
      const usersRest = await getRestCollectionStatus('users', idToken, 1, 250);
      if (usersRest.status === 429) quotaHit = true;
      if (usersRest.docs.length > 0) {
        userDocs = usersRest.docs;
        fetchSucceeded = true;
      } else {
        if (usersRest.ok) fetchSucceeded = true;
        const pubRest = await getRestCollectionStatus('publicProfiles', idToken, 1, 250);
        if (pubRest.status === 429) quotaHit = true;
        if (pubRest.docs.length > 0) {
          userDocs = pubRest.docs;
          fetchSucceeded = true;
        } else if (pubRest.ok) {
          fetchSucceeded = true;
        }
      }
    }

    if (userDocs.length > 0) {
      cachedUserBase = { docs: userDocs, fetchedAt: Date.now() };
      return { docs: userDocs, ok: true, quotaExceeded: false, fromCache: false };
    }

    // If upstream failed or quota hit, serve stale non-empty cache if available!
    if (cachedUserBase && cachedUserBase.docs.length > 0) {
      return {
        docs: cachedUserBase.docs,
        ok: true,
        quotaExceeded: quotaHit,
        fromCache: true,
      };
    }

    return {
      docs: [],
      ok: fetchSucceeded && !quotaHit,
      quotaExceeded: quotaHit,
      fromCache: false,
    };
  })().finally(() => {
    inFlightUserBasePromise = null;
  });

  return inFlightUserBasePromise;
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

  const baseResult = await loadBaseStudentDocs(params.idToken);
  const userDocs = baseResult.docs;

  // CRITICAL: Do NOT return 200 { ok: true, entries: [] } when Firestore failed or hit 429 quota!
  if (userDocs.length === 0 && !baseResult.ok) {
    return {
      status: 503,
      body: {
        ok: false,
        code: baseResult.quotaExceeded ? 'FIRESTORE_QUOTA_EXCEEDED' : 'FIRESTORE_UNAVAILABLE',
        quotaExceeded: baseResult.quotaExceeded,
        message: 'تعذر جلب الترتيب المباشر مؤقتاً بسبب ضغط على قاعدة البيانات.',
        rankings: [],
        entries: [],
        league: [],
        leagueCities: [],
      },
    };
  }

  const nowMs = Date.now();
  const windowMs = period === 'weekly' ? 7 * 86400000 : period === 'monthly' ? 30 * 86400000 : Infinity;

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

    const uBranch = normalizeBranch(u.branch || u.track);
    const totalPts = Number(u.totalPoints ?? u.points ?? 0) || 0;
    const examsCompleted = Number(u.examsCompleted || 0) || 0;
    const city = normalizeCity(u.city);

    // Build Governorate League across all active students matching optional branch filter
    if (branchFilter === 'all' || uBranch === branchFilter) {
      if (city !== 'غير محدد' && (totalPts > 0 || examsCompleted > 0)) {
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
    if (totalPts <= 0 && examsCompleted <= 0) continue;

    const lastActiveRaw = u.lastActiveAt || u.updatedAt || u.createdAt || '';
    const lastActiveMs = lastActiveRaw ? new Date(lastActiveRaw).getTime() : 0;
    const isWithinWindow = !lastActiveRaw || (lastActiveMs > 0 && nowMs - lastActiveMs <= windowMs);

    let points = totalPts;
    if (period === 'weekly') {
      const wp = u.weeklyPoints !== undefined && u.weeklyPoints !== null ? Number(u.weeklyPoints) : totalPts;
      points = isWithinWindow ? (wp > 0 ? wp : totalPts) : 0;
    } else if (period === 'monthly') {
      const mp = u.monthlyPoints !== undefined && u.monthlyPoints !== null ? Number(u.monthlyPoints) : totalPts;
      points = isWithinWindow ? (mp > 0 ? mp : totalPts) : 0;
    }

    const unameKey = String(u.username || uid).trim().toLowerCase();
    const entry = {
      uid,
      username: u.username || `user_${uid.slice(0, 6)}`,
      displayName: u.displayName || u.username || 'طالب توجيهي',
      photoURL: u.photoURL || u.avatar || '',
      branch: uBranch === 'other' ? 'علمي' : uBranch,
      city,
      points,
      totalPoints: totalPts,
      examsCompleted,
      streakDays: Number(u.streakDays || 0),
      isCurrentUser: uid === params.authUser.uid,
    };

    const existing = bestByUsername.get(unameKey);
    if (!existing || entry.totalPoints > existing.totalPoints || entry.isCurrentUser) {
      bestByUsername.set(unameKey, entry);
    }
  }

  let rankings = Array.from(bestByUsername.values());
  if (period === 'weekly' || period === 'monthly') {
    const activePeriod = rankings.filter((r) => r.points > 0);
    if (activePeriod.length > 0) {
      rankings = activePeriod;
    }
  }

  rankings = rankings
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
      cachedFallback: baseResult.fromCache,
      authoritativeEmpty: baseResult.ok && rankings.length === 0,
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
