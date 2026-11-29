import React, { useEffect, useMemo, useState } from 'react';
import {
  MessageSquare,
  Plus,
  Search,
  ThumbsUp,
  CheckCircle2,
  Flag,
  Send,
  X,
  Loader2,
  BookOpen,
  Award,
  WifiOff,
  Filter,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { useOffline } from '../context/OfflineContext';
import {
  subscribeToForumPosts,
  createForumPost,
  toggleForumPostLike,
  fetchForumReplies,
  addForumReply,
  toggleReplyHelpful,
  markForumPostResolved,
  reportForumPost,
  deleteForumPost,
} from '../lib/forumService';
import type { ForumPost, ForumReply, SubjectId } from '../types';

const SUBJECT_CHOICES: Array<{ id: SubjectId; labelAr: string; labelEn: string; branches: Array<'all' | 'علمي' | 'أدبي'> }> = [
  { id: 'all', labelAr: 'الكل', labelEn: 'All', branches: ['all', 'علمي', 'أدبي'] },
  { id: 'arabic', labelAr: 'اللغة العربية', labelEn: 'Arabic', branches: ['all', 'علمي', 'أدبي'] },
  { id: 'english', labelAr: 'اللغة الإنجليزية', labelEn: 'English', branches: ['all', 'علمي', 'أدبي'] },
  { id: 'islamic_studies', labelAr: 'التربية الإسلامية', labelEn: 'Islamic Studies', branches: ['all', 'علمي', 'أدبي'] },
  { id: 'physics', labelAr: 'الفيزياء', labelEn: 'Physics', branches: ['all', 'علمي'] },
  { id: 'chemistry', labelAr: 'الكيمياء', labelEn: 'Chemistry', branches: ['all', 'علمي'] },
  { id: 'math', labelAr: 'الرياضيات', labelEn: 'Mathematics', branches: ['all', 'علمي', 'أدبي'] },
  { id: 'biology', labelAr: 'الأحياء', labelEn: 'Biology', branches: ['all', 'علمي'] },
  { id: 'history', labelAr: 'تاريخ الأردن', labelEn: 'Jordan History', branches: ['all', 'أدبي'] },
  { id: 'geography', labelAr: 'الجغرافيا', labelEn: 'Geography', branches: ['all', 'أدبي'] },
  { id: 'computer', labelAr: 'علوم الحاسوب', labelEn: 'Computer Science', branches: ['all', 'أدبي'] },
  { id: 'other', labelAr: 'استفسار عام', labelEn: 'General', branches: ['all', 'علمي', 'أدبي'] },
];

export const CommunityForumView: React.FC = () => {
  const { profile } = useAuth();
  const { language, t } = useLanguage();
  const { isOnline } = useOffline();

  const [posts, setPosts] = useState<ForumPost[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [subjectFilter, setSubjectFilter] = useState<SubjectId>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [unresolvedOnly, setUnresolvedOnly] = useState(false);

  // Create Post Modal
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [newSubject, setNewSubject] = useState<SubjectId>('arabic');
  const [newTitle, setNewTitle] = useState('');
  const [newBody, setNewBody] = useState('');
  const [isCreating, setIsCreating] = useState(false);

  // Selected Thread Modal / Drawer
  const [activePost, setActivePost] = useState<ForumPost | null>(null);
  const [replies, setReplies] = useState<ForumReply[]>([]);
  const [isLoadingReplies, setIsLoadingReplies] = useState(false);
  const [replyText, setReplyText] = useState('');
  const [isSendingReply, setIsSendingReply] = useState(false);

  // Report Post Modal
  const [reportTarget, setReportTarget] = useState<ForumPost | null>(null);
  const [reportReason, setReportReason] = useState('');
  const [isReporting, setIsReporting] = useState(false);

  // Delete Post Modal
  const [postToDelete, setPostToDelete] = useState<ForumPost | null>(null);
  const [isDeletingPost, setIsDeletingPost] = useState(false);

  // Inline feedback banner (replaces alert/prompt)
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  useEffect(() => {
    setIsLoading(true);
    const unsub = subscribeToForumPosts(
      (list) => {
        setPosts(list);
        setIsLoading(false);
      },
      (err) => {
        setIsLoading(false);
        const msg = String(err?.message || '').toLowerCase();
        if (msg.includes('permission') || msg.includes('insufficient')) {
          setFeedback({
            type: 'error',
            message: 'تعذر تحميل منشورات المنتدى بسبب صلاحيات قاعدة البيانات (Missing or insufficient permissions). يجب نشر ملف firestore.rules في لوحة Firebase.',
          });
        }
      }
    );
    return () => unsub();
  }, []);

  // Keep activePost synchronized with real-time updates
  useEffect(() => {
    if (!activePost) return;
    const updated = posts.find((p) => p.id === activePost.id);
    if (updated) {
      setActivePost(updated);
    }
  }, [posts, activePost?.id]);

  const userBranch = profile?.branch === 'أدبي' ? 'أدبي' : profile?.branch === 'علمي' ? 'علمي' : 'all';

  const availableSubjects = useMemo(() => {
    return SUBJECT_CHOICES.filter((s) => s.branches.includes('all') || s.branches.includes(userBranch));
  }, [userBranch]);

  const filteredPosts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return posts.filter((post) => {
      if (subjectFilter !== 'all' && post.subject !== subjectFilter) return false;
      if (unresolvedOnly && post.resolved) return false;
      if (q) {
        const hay = `${post.title} ${post.body} ${post.subjectNameAr} ${post.authorName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [posts, subjectFilter, unresolvedOnly, searchQuery]);

  const openThread = async (post: ForumPost) => {
    setActivePost(post);
    setReplies([]);
    setReplyText('');
    setIsLoadingReplies(true);
    try {
      const list = await fetchForumReplies(post.id);
      setReplies(list);
    } catch {
      setReplies([]);
    } finally {
      setIsLoadingReplies(false);
    }
  };

  const handleCreatePost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile?.uid) return;
    if (!newTitle.trim() || !newBody.trim()) {
      setFeedback({ type: 'error', message: 'يرجى كتابة عنوان واضح وتفاصيل السؤال.' });
      return;
    }

    const subjMeta = SUBJECT_CHOICES.find((s) => s.id === newSubject) || SUBJECT_CHOICES[1];
    try {
      setIsCreating(true);
      setFeedback(null);
      await createForumPost({
        authorId: profile.uid,
        authorName: profile.displayName || profile.username,
        authorPhoto: profile.photoURL,
        authorBranch: profile.branch || 'عام',
        subject: newSubject,
        subjectNameAr: subjMeta.labelAr,
        title: newTitle,
        body: newBody,
      });
      setNewTitle('');
      setNewBody('');
      setIsCreateOpen(false);
      setFeedback({ type: 'success', message: 'تم نشر سؤالك في المنتدى بنجاح!' });
    } catch (err: any) {
      const rawMsg = String(err?.message || '');
      const isPerm = rawMsg.toLowerCase().includes('permission') || rawMsg.toLowerCase().includes('insufficient');
      setFeedback({
        type: 'error',
        message: isPerm
          ? 'فشل النشر: صلاحيات Firestore غير مفعلة للمنتدى (Missing or insufficient permissions). يرجى نشر ملف firestore.rules.'
          : rawMsg || 'تعذر نشر السؤال، تحقق من اتصالك بالإنترنت.',
      });
    } finally {
      setIsCreating(false);
    }
  };

  const handleToggleLike = async (e: React.MouseEvent, post: ForumPost) => {
    e.stopPropagation();
    if (!profile?.uid) return;
    const liked = Array.isArray(post.likedBy) && post.likedBy.includes(profile.uid);
    try {
      await toggleForumPostLike(post.id, profile.uid, liked);
    } catch {}
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile?.uid || !activePost || !replyText.trim()) return;
    try {
      setIsSendingReply(true);
      const created = await addForumReply({
        postId: activePost.id,
        authorId: profile.uid,
        authorName: profile.displayName || profile.username,
        authorPhoto: profile.photoURL,
        body: replyText,
      });
      setReplies((prev) => [...prev, created]);
      setReplyText('');
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'تعذر إرسال الإجابة.' });
    } finally {
      setIsSendingReply(false);
    }
  };

  const handleToggleHelpful = async (reply: ForumReply) => {
    if (!profile?.uid || !activePost) return;
    const already = Array.isArray(reply.helpfulBy) && reply.helpfulBy.includes(profile.uid);
    setReplies((prev) =>
      prev.map((r) =>
        r.id === reply.id
          ? {
              ...r,
              helpfulCount: Math.max(0, (r.helpfulCount || 0) + (already ? -1 : 1)),
              helpfulBy: already
                ? (r.helpfulBy || []).filter((id) => id !== profile.uid)
                : [...(r.helpfulBy || []), profile.uid],
            }
          : r
      )
    );
    try {
      await toggleReplyHelpful(activePost.id, reply.id, profile.uid, already);
    } catch {}
  };

  const handleAcceptReply = async (reply: ForumReply) => {
    if (!activePost || !profile?.uid || activePost.authorId !== profile.uid) return;
    const nextResolved = !(activePost.resolved && activePost.acceptedReplyId === reply.id);
    try {
      await markForumPostResolved(activePost.id, reply.id, nextResolved);
      setReplies((prev) =>
        prev.map((r) => ({ ...r, isAccepted: nextResolved && r.id === reply.id }))
      );
      setActivePost((prev) =>
        prev ? { ...prev, resolved: nextResolved, acceptedReplyId: nextResolved ? reply.id : null } : prev
      );
    } catch {}
  };

  const handleReportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile?.uid || !reportTarget) return;
    try {
      setIsReporting(true);
      await reportForumPost({
        postId: reportTarget.id,
        postTitle: reportTarget.title,
        reporterId: profile.uid,
        reporterName: profile.displayName || profile.username,
        reason: reportReason || 'محتوى غير مناسب',
      });
      setReportTarget(null);
      setReportReason('');
      setFeedback({ type: 'success', message: 'تم إرسال البلاغ للمراجعة من فريق الإشراف.' });
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'فشل إرسال البلاغ.' });
    } finally {
      setIsReporting(false);
    }
  };

  const handleConfirmDeletePost = async () => {
    if (!postToDelete || !profile?.uid) return;
    const canDelete =
      postToDelete.authorId === profile.uid ||
      profile.role === 'admin' ||
      profile.role === 'super_admin';
    if (!canDelete) {
      setFeedback({ type: 'error', message: 'ليس لديك صلاحية لحذف هذا المنشور.' });
      setPostToDelete(null);
      return;
    }

    try {
      setIsDeletingPost(true);
      await deleteForumPost(postToDelete.id);
      setPosts((prev) => prev.filter((p) => p.id !== postToDelete.id));
      if (activePost?.id === postToDelete.id) {
        setActivePost(null);
      }
      setFeedback({ type: 'success', message: 'تم حذف المنشور بنجاح.' });
      setPostToDelete(null);
    } catch (err: any) {
      const rawMsg = String(err?.message || '');
      setFeedback({
        type: 'error',
        message: rawMsg || 'تعذر حذف المنشور، يرجى المحاولة لاحقاً.',
      });
    } finally {
      setIsDeletingPost(false);
    }
  };

  return (
    <div id="community-forum-view" className="space-y-5 pb-20 md:pb-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <MessageSquare className="w-6 h-6 text-blue-600 dark:text-blue-400" />
            <span>{language === 'en' ? 'Tawjihi Study Forum' : 'منتدى الأسئلة والمناقشات'}</span>
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            {language === 'en'
              ? 'Ask questions by subject, help peers, and mark verified solutions.'
              : 'اسأل زملاءك حسب المادة، شارك الحلول والملخصات، واعتمد أفضل إجابة.'}
          </p>
        </div>

        <button
          id="forum-new-post-btn"
          type="button"
          disabled={!isOnline}
          onClick={() => setIsCreateOpen(true)}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 dark:disabled:bg-slate-700 disabled:text-slate-500 disabled:cursor-not-allowed text-white text-xs sm:text-sm font-bold shadow-xs transition-all cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>{language === 'en' ? 'Ask a Question' : 'طرح سؤال جديد'}</span>
        </button>
      </div>

      {!isOnline && (
        <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs font-bold text-amber-800 dark:text-amber-300 flex items-center gap-2">
          <WifiOff className="w-4 h-4 shrink-0" />
          <span>يتطلب المنتدى اتصالاً بالإنترنت لنشر الأسئلة والردود الجديدة.</span>
        </div>
      )}

      {feedback && (
        <div
          className={`px-4 py-3 rounded-xl border text-xs font-bold flex items-center justify-between gap-2 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
              : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-red-700 dark:text-red-300'
          }`}
        >
          <span>{feedback.message}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="p-1 rounded hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Search & Filters */}
      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('action.search', 'ابحث في الأسئلة والمواضيع...')}
              className="w-full pr-10 pl-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111625] text-xs sm:text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <button
            type="button"
            onClick={() => setUnresolvedOnly((v) => !v)}
            className={`inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl border text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              unresolvedOnly
                ? 'bg-blue-50 dark:bg-blue-950/50 border-blue-500 text-blue-700 dark:text-blue-300'
                : 'bg-white dark:bg-[#111625] border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            <Filter className="w-3.5 h-3.5" />
            <span>منشورات غير محلولة فقط</span>
          </button>
        </div>

        {/* Subject Filter Tabs */}
        <div className="flex flex-wrap items-center gap-1.5">
          {availableSubjects.map((sub) => (
            <button
              key={sub.id}
              type="button"
              onClick={() => setSubjectFilter(sub.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                subjectFilter === sub.id
                  ? 'bg-blue-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800'
              }`}
            >
              {language === 'en' ? sub.labelEn : sub.labelAr}
            </button>
          ))}
        </div>
      </div>

      {/* Posts List */}
      {isLoading ? (
        <div className="py-16 flex flex-col items-center justify-center gap-2 text-xs text-slate-400">
          <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
          <span>جارٍ تحميل نقاشات المنتدى...</span>
        </div>
      ) : filteredPosts.length === 0 ? (
        <div className="py-14 px-6 text-center rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111625] space-y-3">
          <BookOpen className="w-9 h-9 text-slate-300 dark:text-slate-600 mx-auto" />
          <h3 className="text-sm font-bold text-slate-800 dark:text-white">
            لا توجد مشاركات مطابقة حالياً
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            كن أول من يطرح سؤالاً في هذه المادة أو جرّب تعديل كلمات البحث والفلتر.
          </p>
          <button
            type="button"
            onClick={() => {
              setSubjectFilter('all');
              setSearchQuery('');
              setUnresolvedOnly(false);
            }}
            className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold cursor-pointer"
          >
            إعادة ضبط الفلاتر
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredPosts.map((post) => {
            const liked = profile?.uid ? (post.likedBy || []).includes(profile.uid) : false;
            return (
              <div
                key={post.id}
                onClick={() => openThread(post)}
                className="p-4 sm:p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111625] hover:border-blue-400/70 transition-colors cursor-pointer space-y-2.5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white leading-snug">
                      {post.title}
                    </h3>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="font-semibold text-slate-700 dark:text-slate-200">{post.authorName}</span>
                      <span aria-hidden="true">·</span>
                      <span>{post.subjectNameAr}</span>
                      {post.authorBranch && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{post.authorBranch}</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span>{new Date(post.createdAt).toLocaleDateString('ar-EG')}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {post.resolved && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-400 shrink-0">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>محلول</span>
                      </span>
                    )}
                    {profile?.uid && (post.authorId === profile.uid || profile.role === 'admin' || profile.role === 'super_admin') && (
                      <button
                        type="button"
                        title="حذف هذا المنشور"
                        aria-label="حذف هذا المنشور"
                        onClick={(e) => {
                          e.stopPropagation();
                          setPostToDelete(post);
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 border border-transparent hover:border-rose-200 dark:hover:border-rose-900 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>حذف</span>
                      </button>
                    )}
                  </div>
                </div>

                <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed line-clamp-3 whitespace-pre-line">
                  {post.body}
                </p>

                <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800/80 text-xs">
                  <div className="flex items-center gap-4">
                    <button
                      type="button"
                      onClick={(e) => handleToggleLike(e, post)}
                      className={`inline-flex items-center gap-1.5 font-semibold transition-colors cursor-pointer tabular-nums ${
                        liked
                          ? 'text-blue-600 dark:text-blue-400'
                          : 'text-slate-500 dark:text-slate-400 hover:text-blue-600'
                      }`}
                    >
                      <ThumbsUp className="w-3.5 h-3.5" />
                      <span>{post.likesCount || 0}</span>
                    </button>

                    <span className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400 font-semibold tabular-nums">
                      <MessageSquare className="w-3.5 h-3.5" />
                      <span>{post.repliesCount || 0} إجابة</span>
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setReportTarget(post);
                    }}
                    className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-rose-500 transition-colors cursor-pointer"
                    title="إبلاغ عن محتوى"
                  >
                    <Flag className="w-3 h-3" />
                    <span>إبلاغ</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create Post Modal */}
      {isCreateOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-3xl bg-white dark:bg-[#111625] border border-slate-200 dark:border-slate-800 p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <h3 className="font-bold text-base text-slate-900 dark:text-white">
                طرح سؤال دراسي في المنتدى
              </h3>
              <button
                type="button"
                onClick={() => setIsCreateOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreatePost} className="space-y-3.5">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  المادة الدراسية
                </label>
                <select
                  value={newSubject}
                  onChange={(e) => setNewSubject(e.target.value as SubjectId)}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#182032] text-xs sm:text-sm text-slate-900 dark:text-white"
                >
                  {availableSubjects
                    .filter((s) => s.id !== 'all')
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.labelAr}
                      </option>
                    ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  عنوان السؤال
                </label>
                <input
                  type="text"
                  required
                  maxLength={200}
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="مثال: كيف نميّز بين حالات كسر همزة إنّ؟"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#182032] text-xs sm:text-sm text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  التفاصيل والمحاولة
                </label>
                <textarea
                  rows={4}
                  required
                  maxLength={4000}
                  value={newBody}
                  onChange={(e) => setNewBody(e.target.value)}
                  placeholder="اشرح الجزء غير الواضح أو اكتب خطوات الحل التي وصلت إليها..."
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#182032] text-xs sm:text-sm text-slate-900 dark:text-white"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsCreateOpen(false)}
                  className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-bold cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={isCreating || !newTitle.trim() || !newBody.trim()}
                  className="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 dark:disabled:bg-slate-700 disabled:text-slate-500 disabled:cursor-not-allowed text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  {isCreating && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>نشر السؤال</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Thread Replies Modal */}
      {activePost && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-xs">
          <div className="w-full max-w-2xl max-h-[88vh] flex flex-col rounded-3xl bg-white dark:bg-[#111625] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
            <div className="p-4 sm:p-5 border-b border-slate-100 dark:border-slate-800 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[11px] font-semibold text-blue-600 dark:text-blue-400">
                  {activePost.subjectNameAr} · {activePost.authorName}
                </div>
                <h3 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white mt-0.5">
                  {activePost.title}
                </h3>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {profile?.uid && (activePost.authorId === profile.uid || profile.role === 'admin' || profile.role === 'super_admin') && (
                  <button
                    type="button"
                    title="حذف هذا السؤال"
                    onClick={() => setPostToDelete(activePost)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-rose-200 dark:border-rose-900/50 bg-rose-50/60 dark:bg-rose-950/30 text-rose-600 dark:text-rose-400 text-xs font-bold hover:bg-rose-100 dark:hover:bg-rose-950/60 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>حذف السؤال</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setActivePost(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5">
              <div className="text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-line pb-4 border-b border-slate-100 dark:border-slate-800">
                {activePost.body}
              </div>

              <div className="space-y-3">
                <h4 className="text-xs font-bold text-slate-500 dark:text-slate-400">
                  الإجابات والمناقشة ({replies.length})
                </h4>

                {isLoadingReplies ? (
                  <div className="py-8 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
                    <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
                    <span>جارٍ تحميل الإجابات...</span>
                  </div>
                ) : replies.length === 0 ? (
                  <p className="py-6 text-center text-xs text-slate-400">
                    لا توجد إجابات بعد. شارك زميلك بالحل الصحيح!
                  </p>
                ) : (
                  replies.map((reply) => {
                    const isAccepted = Boolean(reply.isAccepted || (activePost.resolved && activePost.acceptedReplyId === reply.id));
                    const isHelpful = profile?.uid ? (reply.helpfulBy || []).includes(profile.uid) : false;
                    const isPostAuthor = profile?.uid === activePost.authorId;
                    return (
                      <div
                        key={reply.id}
                        className={`p-3.5 rounded-2xl border space-y-2 ${
                          isAccepted
                            ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-300 dark:border-emerald-800'
                            : 'bg-slate-50 dark:bg-slate-800/50 border-slate-200/80 dark:border-slate-800'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-bold text-slate-800 dark:text-slate-200">
                            {reply.authorName}
                          </span>
                          {isAccepted && (
                            <span className="inline-flex items-center gap-1 font-bold text-emerald-700 dark:text-emerald-400">
                              <Award className="w-3.5 h-3.5" />
                              <span>الحل المعتمد</span>
                            </span>
                          )}
                        </div>
                        <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-300 whitespace-pre-line leading-relaxed">
                          {reply.body}
                        </p>
                        <div className="flex items-center justify-between pt-1 text-[11px]">
                          <button
                            type="button"
                            onClick={() => handleToggleHelpful(reply)}
                            className={`inline-flex items-center gap-1 font-semibold cursor-pointer tabular-nums ${
                              isHelpful ? 'text-blue-600 dark:text-blue-400' : 'text-slate-500 hover:text-blue-600'
                            }`}
                          >
                            <ThumbsUp className="w-3 h-3" />
                            <span>مفيد ({reply.helpfulCount || 0})</span>
                          </button>

                          {isPostAuthor && (
                            <button
                              type="button"
                              onClick={() => handleAcceptReply(reply)}
                              className="text-emerald-700 dark:text-emerald-400 font-bold hover:underline cursor-pointer"
                            >
                              {isAccepted ? 'إلغاء الاعتماد' : 'اعتماد كأفضل حل'}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            <form
              onSubmit={handleSendReply}
              className="p-4 border-t border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-[#0c101c] flex items-center gap-2"
            >
              <input
                type="text"
                value={replyText}
                onChange={(e) => setReplyText(e.target.value)}
                disabled={!isOnline}
                placeholder="اكتب إجابتك أو شرحك هنا..."
                className="flex-1 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#182032] text-xs sm:text-sm text-slate-900 dark:text-white"
              />
              <button
                type="submit"
                disabled={isSendingReply || !replyText.trim() || !isOnline}
                className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 dark:disabled:bg-slate-700 disabled:text-slate-500 disabled:cursor-not-allowed text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                {isSendingReply ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                <span>إرسال</span>
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Report Modal */}
      {reportTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-3xl bg-white dark:bg-[#111625] border border-slate-200 dark:border-slate-800 p-5 shadow-2xl space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="font-bold text-sm text-slate-900 dark:text-white">الإبلاغ عن منشور</h4>
              <button
                type="button"
                onClick={() => setReportTarget(null)}
                className="p-1 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleReportSubmit} className="space-y-3">
              <textarea
                rows={3}
                required
                value={reportReason}
                onChange={(e) => setReportReason(e.target.value)}
                placeholder="اذكر سبب البلاغ (محتوى مسيء، خارج المنهج، سبام...)"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#182032] text-xs text-slate-900 dark:text-white"
              />
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setReportTarget(null)}
                  className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-bold text-slate-600 dark:text-slate-300 cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={isReporting || !reportReason.trim()}
                  className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:bg-slate-300 text-white text-xs font-bold cursor-pointer"
                >
                  {isReporting ? 'جارٍ الإرسال...' : 'إرسال البلاغ'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Post Confirmation Modal */}
      {postToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-3xl bg-white dark:bg-[#111625] border border-slate-200 dark:border-slate-800 p-5 shadow-2xl space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-rose-100 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 flex items-center justify-center mx-auto">
              <Trash2 className="w-6 h-6" />
            </div>
            <div className="text-center space-y-1.5">
              <h4 className="font-bold text-sm sm:text-base text-slate-900 dark:text-white">
                تأكيد حذف المنشور
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                هل أنت متأكد من رغبتك في حذف سؤال «<span className="font-bold text-slate-800 dark:text-slate-200">{postToDelete.title}</span>»؟ سيتم حذف السؤال بشكل نهائي.
              </p>
            </div>
            <div className="flex items-center justify-center gap-2.5 pt-1">
              <button
                type="button"
                disabled={isDeletingPost}
                onClick={() => setPostToDelete(null)}
                className="flex-1 py-2.5 px-4 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-300 transition-colors cursor-pointer disabled:opacity-50"
              >
                إلغاء
              </button>
              <button
                type="button"
                id="forum-confirm-delete-post-btn"
                disabled={isDeletingPost}
                onClick={handleConfirmDeletePost}
                className="flex-1 py-2.5 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
              >
                {isDeletingPost ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>جارٍ الحذف...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>نعم، احذف</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
