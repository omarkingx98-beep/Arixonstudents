import React, { useState, useEffect } from 'react';
import { useAuth } from '../context/AuthContext';
import { useOffline } from '../context/OfflineContext';
import { fetchLeaderboardWithFilters } from '../lib/examService';
import { formatCachedTimeAr, getViewCache, saveViewCache } from '../lib/offlineDb';
import type { LeaderboardEntry, LeagueCityEntry } from '../types';
import { Trophy, Flame, Loader2, WifiOff, Clock, MapPin, Users } from 'lucide-react';

interface LeaderboardViewProps {
  onSelectUser?: (userId: string) => void;
}

export const LeaderboardView: React.FC<LeaderboardViewProps> = ({ onSelectUser }) => {
  const { profile, user } = useAuth();
  const { isOnline } = useOffline();
  const [viewMode, setViewMode] = useState<'students' | 'league'>('students');
  const [period, setPeriod] = useState<'all' | 'weekly' | 'monthly'>('all');
  const [branchFilter, setBranchFilter] = useState<'all' | 'علمي' | 'أدبي'>('all');
  const [entries, setEntries] = useState<Array<LeaderboardEntry & { branch?: string; city?: string }>>([]);
  const [leagueCities, setLeagueCities] = useState<LeagueCityEntry[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [cachedUpdatedAt, setCachedUpdatedAt] = useState<string | null>(null);
  const [offlineNoCache, setOfflineNoCache] = useState<boolean>(false);
  const [syncRefreshTick, setSyncRefreshTick] = useState<number>(0);

  useEffect(() => {
    const handleSyncComplete = () => {
      setSyncRefreshTick((prev) => prev + 1);
    };
    window.addEventListener('arixon:offline-sync-complete', handleSyncComplete);
    return () => {
      window.removeEventListener('arixon:offline-sync-complete', handleSyncComplete);
    };
  }, []);

  useEffect(() => {
    let isMounted = true;
    const uid = user?.uid || profile?.uid || '';
    const cacheId = `leaderboard_v2_${period}_${branchFilter}`;

    async function loadLeaderboard() {
      setIsLoading(true);
      setOfflineNoCache(false);

      if (!isOnline) {
        const cached = uid ? await getViewCache<{ entries: any[]; leagueCities: LeagueCityEntry[] }>(uid, cacheId) : null;
        if (isMounted) {
          if (cached?.data && Array.isArray(cached.data.entries) && cached.data.entries.length > 0) {
            setEntries(
              cached.data.entries.map((entry) => ({
                ...entry,
                isCurrentUser: user ? entry.uid === user.uid : false,
              }))
            );
            setLeagueCities(cached.data.leagueCities || []);
            setCachedUpdatedAt(cached.updatedAt);
            setOfflineNoCache(false);
          } else {
            setEntries([]);
            setLeagueCities([]);
            setCachedUpdatedAt(null);
            setOfflineNoCache(true);
          }
          setIsLoading(false);
        }
        return;
      }

      try {
        const data = await fetchLeaderboardWithFilters(period, branchFilter, {
          forceRefresh: syncRefreshTick > 0,
        });
        if (!isMounted) return;

        const mapped = (data.entries || []).map((entry) => ({
          uid: entry.uid,
          username: entry.username,
          displayName: entry.displayName,
          photoURL: entry.photoURL,
          points: entry.points,
          rank: entry.rank,
          branch: entry.branch,
          city: entry.city,
          isCurrentUser: user ? entry.uid === user.uid : false,
        }));

        if (mapped.length > 0) {
          setEntries(mapped);
          setLeagueCities(data.leagueCities || []);
          setCachedUpdatedAt(data.fromCache ? (data.cachedUpdatedAt || new Date().toISOString()) : null);
          setOfflineNoCache(false);
          if (uid && !data.fromCache) {
            void saveViewCache(uid, cacheId, { entries: mapped, leagueCities: data.leagueCities || [] });
          }
          return;
        }

        // Empty list returned: ONLY accept empty state if explicitly authoritative empty AND no non-empty cache exists
        const cached = uid ? await getViewCache<{ entries: any[]; leagueCities: LeagueCityEntry[] }>(uid, cacheId) : null;
        if (!isMounted) return;
        if (!data.authoritativeEmpty && cached?.data && Array.isArray(cached.data.entries) && cached.data.entries.length > 0) {
          setEntries(
            cached.data.entries.map((entry) => ({
              ...entry,
              isCurrentUser: user ? entry.uid === user.uid : false,
            }))
          );
          setLeagueCities(cached.data.leagueCities || data.leagueCities || []);
          setCachedUpdatedAt(cached.updatedAt);
          setOfflineNoCache(false);
        } else {
          setEntries([]);
          setLeagueCities(data.leagueCities || []);
          setCachedUpdatedAt(null);
          setOfflineNoCache(false);
        }
      } catch (err) {
        console.error('Leaderboard query error:', err);
        const cached = uid ? await getViewCache<{ entries: any[]; leagueCities: LeagueCityEntry[] }>(uid, cacheId) : null;
        if (isMounted) {
          if (cached?.data && Array.isArray(cached.data.entries) && cached.data.entries.length > 0) {
            setEntries(
              cached.data.entries.map((entry) => ({
                ...entry,
                isCurrentUser: user ? entry.uid === user.uid : false,
              }))
            );
            setLeagueCities(cached.data.leagueCities || []);
            setCachedUpdatedAt(cached.updatedAt);
            setOfflineNoCache(false);
          } else {
            setOfflineNoCache(true);
          }
        }
      } finally {
        if (isMounted) {
          setIsLoading(false);
        }
      }
    }
    loadLeaderboard();
    return () => {
      isMounted = false;
    };
  }, [period, branchFilter, user, profile?.uid, isOnline, syncRefreshTick]);

  const userMatchesBranchFilter = branchFilter === 'all' || (profile?.branch || 'علمي') === branchFilter;

  return (
    <div className="space-y-6 pb-20 md:pb-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
              لوحة الصدارة والتصنيف
            </h1>
            <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-400">
              جيل 2009
            </span>
            {branchFilter !== 'all' && (
              <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300">
                فرع: {branchFilter}
              </span>
            )}
          </div>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            تنافس بنزاهة مع نخبة طلبة التوجيهي واصعد نحو القمة مع كل إجابة صحيحة
          </p>
        </div>

        {/* View Mode Switcher: Individual vs Governorates League */}
        <div className="flex p-1 rounded-2xl bg-slate-100 dark:bg-slate-800/70 border border-slate-200/60 dark:border-slate-800 self-start sm:self-auto">
          <button
            type="button"
            id="leaderboard-view-students"
            onClick={() => setViewMode('students')}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
              viewMode === 'students'
                ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            <Trophy className="w-3.5 h-3.5" />
            <span>الترتيب الفردي</span>
          </button>
          <button
            type="button"
            id="leaderboard-view-league"
            onClick={() => setViewMode('league')}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
              viewMode === 'league'
                ? 'bg-white dark:bg-slate-900 text-emerald-600 dark:text-emerald-400 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            <MapPin className="w-3.5 h-3.5" />
            <span>دوري المحافظات</span>
          </button>
        </div>
      </div>

      {/* Offline / Cached Notice Banner */}
      {(!isOnline || cachedUpdatedAt) && (
        <div
          id="leaderboard-offline-banner"
          className="rounded-2xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/90 dark:bg-amber-950/30 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-800 dark:text-amber-200"
        >
          <div className="flex items-center gap-2 font-bold">
            <WifiOff className="w-4 h-4 text-amber-600 shrink-0" />
            <span>
              {cachedUpdatedAt
                ? 'تعرض هذه القائمة آخر نسخة محفوظة على جهازك'
                : 'يتطلب اتصالًا بالإنترنت لعرض الترتيب المباشر'}
            </span>
          </div>
          {cachedUpdatedAt && (
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold bg-white/80 dark:bg-slate-900/70 px-2.5 py-1 rounded-lg border border-amber-200/70 dark:border-amber-800">
              <Clock className="w-3 h-3" />
              <span>آخر تحديث: {formatCachedTimeAr(cachedUpdatedAt)}</span>
            </span>
          )}
        </div>
      )}

      {/* Control Tabs: Time Period & Academic Track */}
      <div className="space-y-3">
        {/* Period Tabs */}
        <div className="flex p-1 rounded-2xl bg-slate-100 dark:bg-slate-800/70 border border-slate-200/60 dark:border-slate-800 max-w-md">
          {[
            { id: 'all' as const, label: 'الترتيب العام' },
            { id: 'weekly' as const, label: 'الأسبوعي (7 أيام)' },
            { id: 'monthly' as const, label: 'الشهري (30 يوماً)' },
          ].map((tab) => {
            const isActive = period === tab.id;
            return (
              <button
                key={tab.id}
                id={`leaderboard-tab-${tab.id}`}
                onClick={() => setPeriod(tab.id)}
                className={`flex-1 py-2 text-xs sm:text-sm font-bold rounded-xl transition-all cursor-pointer ${
                  isActive
                    ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Branch Filter Tabs */}
        <div className="flex items-center gap-2 flex-wrap pb-1">
          <span className="text-xs text-slate-400 font-bold whitespace-nowrap pl-1">تصنيف الفرع:</span>
          {[
            { id: 'all' as const, label: 'جميع الفروع' },
            { id: 'علمي' as const, label: 'الفرع العلمي' },
            { id: 'أدبي' as const, label: 'الفرع الأدبي' },
          ].map((b) => {
            const isSelected = branchFilter === b.id;
            return (
              <button
                key={b.id}
                id={`leaderboard-branch-${b.id}`}
                onClick={() => setBranchFilter(b.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                  isSelected
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'bg-white dark:bg-[#111625] border border-slate-200/80 dark:border-slate-800/80 text-slate-600 dark:text-slate-400 hover:border-blue-400'
                }`}
              >
                {b.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Loading state */}
      {isLoading && (
        <div className="py-12 flex flex-col items-center justify-center gap-2 text-slate-400">
          <Loader2 className="w-7 h-7 animate-spin text-blue-500" />
          <span className="text-xs">جارٍ جلب الترتيب المباشر من قاعدة البيانات...</span>
        </div>
      )}

      {/* Offline with no cached entries */}
      {!isLoading && offlineNoCache && entries.length === 0 && (
        <div
          id="leaderboard-offline-empty"
          className="rounded-3xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#111625] p-8 sm:p-12 text-center shadow-xs max-w-xl mx-auto my-4 space-y-3"
        >
          <div className="w-16 h-16 mx-auto rounded-2xl bg-amber-50 dark:bg-amber-950/50 border border-amber-100 dark:border-amber-900/50 flex items-center justify-center text-amber-500">
            <WifiOff className="w-8 h-8" />
          </div>
          <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white">
            يتطلب اتصالًا بالإنترنت
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
            لا توجد نسخة محفوظة مسبقاً لهذا التصنيف على جهازك. عند عودة الاتصال بالإنترنت سيتم تحديث الترتيب والاحتفاظ بآخر نسخة للعرض لاحقاً.
          </p>
        </div>
      )}

      {/* VIEW: GOVERNORATES LEAGUE */}
      {!isLoading && !offlineNoCache && viewMode === 'league' && (
        leagueCities.length === 0 ? (
          <div className="rounded-3xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#111625] p-8 text-center shadow-xs max-w-xl mx-auto">
            <MapPin className="w-10 h-10 mx-auto text-slate-300 dark:text-slate-700 mb-3" />
            <h2 className="text-lg font-bold text-slate-900 dark:text-white mb-1">
              لا توجد بيانات كافية لدوري المحافظات في هذا التصنيف
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              يُحسب ترتيب المحافظات تلقائياً من مجموع نقاط الطلبة المشاركين في كل محافظة.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {leagueCities.map((cityItem) => (
              <div
                key={cityItem.city}
                className="p-5 rounded-3xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#111625] shadow-xs flex items-center justify-between gap-4"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <div
                    className={`w-10 h-10 rounded-2xl flex items-center justify-center font-black text-sm shrink-0 tabular-nums ${
                      cityItem.rank === 1
                        ? 'bg-amber-400 text-amber-950'
                        : cityItem.rank === 2
                        ? 'bg-slate-300 text-slate-800'
                        : cityItem.rank === 3
                        ? 'bg-amber-700 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    #{cityItem.rank}
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-bold text-base text-slate-900 dark:text-white truncate">
                      {cityItem.city}
                    </h3>
                    <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 flex-wrap">
                      <span className="inline-flex items-center gap-1 tabular-nums">
                        <Users className="w-3 h-3" />
                        {cityItem.studentsCount} طالب
                      </span>
                      <span>•</span>
                      <span className="tabular-nums">المعدل: {cityItem.avgPoints} نقطة</span>
                    </div>
                    <p className="text-[11px] text-blue-600 dark:text-blue-400 mt-1 truncate">
                      المتصدر: {cityItem.topStudentName} ({cityItem.topStudentPoints.toLocaleString()} ن)
                    </p>
                  </div>
                </div>
                <div className="text-left shrink-0">
                  <div className="text-lg font-black text-slate-900 dark:text-white tabular-nums">
                    {cityItem.totalPoints.toLocaleString()}
                  </div>
                  <div className="text-[10px] text-slate-400">مجموع النقاط</div>
                </div>
              </div>
            ))}
          </div>
        )
      )}

      {/* VIEW: INDIVIDUAL STUDENTS — Empty State (#17 branch-safe) */}
      {!isLoading && !offlineNoCache && viewMode === 'students' && entries.length === 0 && (
        <div
          id="leaderboard-empty-state"
          className="rounded-3xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#111625] p-8 sm:p-12 text-center shadow-xs max-w-xl mx-auto my-4"
        >
          <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-amber-50 dark:bg-amber-950/50 border border-amber-100 dark:border-amber-900/50 flex items-center justify-center text-amber-500">
            <Flame className="w-8 h-8" />
          </div>

          <h2 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white mb-2">
            لسه ما في ترتيب لهذا التصنيف، كن أول من يبدأ 🔥
          </h2>

          <p className="text-sm text-slate-500 dark:text-slate-400 leading-relaxed mb-6">
            {branchFilter === 'أدبي'
              ? 'لم يحصل أي طالب من الفرع الأدبي على نقاط في هذه الفترة بعد. عند إتمام امتحانات الفرع الأدبي ستظهر النتائج تلقائياً!'
              : branchFilter === 'علمي'
              ? 'لم يحصل أي طالب من الفرع العلمي على نقاط في هذه الفترة بعد. عند إتمام الامتحانات التنافسية ستظهر النتائج تلقائياً!'
              : 'لم يحصل أي طالب على نقاط في هذه الفترة بعد. عند إتمام الامتحانات التنافسية ستظهر أسماء المتصدرين تلقائياً!'}
          </p>

          {/* Current User Card indicator ONLY if user belongs to filtered branch */}
          {profile && userMatchesBranchFilter && (
            <div className="p-4 rounded-2xl bg-blue-50/60 dark:bg-blue-950/30 border border-blue-200/60 dark:border-blue-900/40 text-right">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <img
                    src={profile.photoURL || 'https://api.dicebear.com/7.x/bottts-neutral/svg?seed=Arixon1'}
                    alt={profile.username}
                    className="w-10 h-10 rounded-xl bg-white object-cover"
                  />
                  <div>
                    <h4 className="font-bold text-sm text-slate-900 dark:text-white">
                      {profile.displayName}
                    </h4>
                    <p className="text-xs text-blue-600 dark:text-blue-400 font-mono" dir="ltr">
                      @{profile.username}
                    </p>
                  </div>
                </div>
                <div className="text-left">
                  <span className="text-xs text-slate-400 block">نقاطك الكلية</span>
                  <span className="text-base font-black text-slate-900 dark:text-white tabular-nums">
                    {profile.totalPoints} نقطة
                  </span>
                </div>
              </div>
            </div>
          )}

          {profile && !userMatchesBranchFilter && (
            <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
              أنت مسجل حالياً في فرع <strong className="text-slate-700 dark:text-slate-200">{profile.branch || 'علمي'}</strong> — يمكنك التبديل لفرعك من الأعلى لرؤية ترتيبك.
            </div>
          )}
        </div>
      )}

      {/* VIEW: INDIVIDUAL STUDENTS — Real List */}
      {!isLoading && !offlineNoCache && viewMode === 'students' && entries.length > 0 && (
        <div className="rounded-3xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#111625] overflow-hidden shadow-xs">
          {/* Table Header */}
          <div className="grid grid-cols-12 px-4 sm:px-6 py-3 border-b border-slate-100 dark:border-slate-800 text-xs font-semibold text-slate-400">
            <div className="col-span-2 sm:col-span-1 text-center">المركز</div>
            <div className="col-span-7 sm:col-span-8">اسم المستخدم</div>
            <div className="col-span-3 text-left">النقاط</div>
          </div>

          {/* Rows */}
          <div className="divide-y divide-slate-100 dark:divide-slate-800/60">
            {entries.map((entry) => {
              const isFirst = entry.rank === 1;
              const isSecond = entry.rank === 2;
              const isThird = entry.rank === 3;

              return (
                <div
                  key={entry.uid}
                  id={`leaderboard-row-${entry.uid}`}
                  onClick={() => onSelectUser && onSelectUser(entry.uid)}
                  className={`grid grid-cols-12 items-center px-4 sm:px-6 py-3.5 transition-all cursor-pointer ${
                    entry.isCurrentUser
                      ? 'bg-blue-50/70 dark:bg-blue-950/40 border-r-4 border-r-blue-600'
                      : 'hover:bg-blue-50/40 dark:hover:bg-slate-800/60'
                  }`}
                  title="اضغط لعرض الملف العام للطالب والمراسلة"
                >
                  {/* Rank Column */}
                  <div className="col-span-2 sm:col-span-1 flex items-center justify-center">
                    {isFirst ? (
                      <span className="flex items-center justify-center w-7 h-7 rounded-full bg-amber-400 text-amber-950 font-black text-xs shadow-sm tabular-nums">
                        1
                      </span>
                    ) : isSecond ? (
                      <span className="flex items-center justify-center w-7 h-7 rounded-full bg-slate-300 text-slate-800 font-black text-xs tabular-nums">
                        2
                      </span>
                    ) : isThird ? (
                      <span className="flex items-center justify-center w-7 h-7 rounded-full bg-amber-700 text-white font-black text-xs tabular-nums">
                        3
                      </span>
                    ) : (
                      <span className="text-xs font-bold text-slate-500 dark:text-slate-400 tabular-nums">
                        #{entry.rank}
                      </span>
                    )}
                  </div>

                  {/* Username & Avatar */}
                  <div className="col-span-7 sm:col-span-8 flex items-center gap-3">
                    <img
                      src={entry.photoURL || 'https://api.dicebear.com/7.x/bottts-neutral/svg?seed=Arixon1'}
                      alt={entry.username}
                      className="w-9 h-9 rounded-xl object-cover border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-sm font-bold text-slate-900 dark:text-white truncate">
                          {entry.displayName || entry.username}
                        </span>
                        {entry.branch && (
                          <span className="text-[9px] font-semibold px-1.5 py-0.2 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                            {entry.branch}
                          </span>
                        )}
                        {entry.isCurrentUser && (
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-blue-600 text-white flex-shrink-0">
                            أنت
                          </span>
                        )}
                      </div>
                      <span className="text-xs text-blue-600 dark:text-blue-400 font-mono" dir="ltr">
                        @{entry.username}
                      </span>
                    </div>
                  </div>

                  {/* Points */}
                  <div className="col-span-3 text-left">
                    <span className="font-black text-sm sm:text-base font-['Plus_Jakarta_Sans',sans-serif] text-slate-900 dark:text-white tabular-nums">
                      {entry.points.toLocaleString()}
                    </span>
                    <span className="text-[10px] text-slate-400 block">نقطة</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
