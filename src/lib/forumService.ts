import {
  collection,
  doc,
  addDoc,
  getDocs,
  updateDoc,
  arrayUnion,
  arrayRemove,
  increment,
  query,
  orderBy,
  limit,
  onSnapshot,
  setDoc,
  deleteDoc,
} from 'firebase/firestore';
import { db, sanitizeFirestoreData } from './firebase';
import type { ForumPost, ForumReply, SubjectId } from '../types';

const POSTS_COL = 'forumPosts';

export function subscribeToForumPosts(
  callback: (posts: ForumPost[]) => void,
  onError?: (err: Error) => void
): () => void {
  const q = query(collection(db, POSTS_COL), orderBy('createdAt', 'desc'), limit(80));
  return onSnapshot(
    q,
    (snap) => {
      const posts: ForumPost[] = [];
      snap.forEach((d) => {
        posts.push({ ...(d.data() as ForumPost), id: d.id });
      });
      callback(posts);
    },
    (err) => {
      console.warn('[forumService] Subscription notice:', err?.message);
      callback([]);
      if (onError) onError(err);
    }
  );
}

export async function createForumPost(params: {
  authorId: string;
  authorName: string;
  authorPhoto?: string;
  authorBranch?: string;
  subject: SubjectId;
  subjectNameAr: string;
  title: string;
  body: string;
  tags?: string[];
}): Promise<string> {
  const now = new Date().toISOString();
  const payload = sanitizeFirestoreData({
    authorId: params.authorId,
    authorName: params.authorName,
    authorPhoto: params.authorPhoto || null,
    authorBranch: params.authorBranch || 'عام',
    subject: params.subject,
    subjectNameAr: params.subjectNameAr,
    title: params.title.trim(),
    body: params.body.trim(),
    tags: (params.tags || []).filter(Boolean).slice(0, 5),
    likesCount: 0,
    likedBy: [],
    repliesCount: 0,
    resolved: false,
    acceptedReplyId: null,
    createdAt: now,
    updatedAt: now,
  });

  const docRef = await addDoc(collection(db, POSTS_COL), payload);
  return docRef.id;
}

export async function toggleForumPostLike(
  postId: string,
  userId: string,
  alreadyLiked: boolean
): Promise<void> {
  const ref = doc(db, POSTS_COL, postId);
  await updateDoc(ref, {
    likedBy: alreadyLiked ? arrayRemove(userId) : arrayUnion(userId),
    likesCount: increment(alreadyLiked ? -1 : 1),
    updatedAt: new Date().toISOString(),
  });
}

export async function fetchForumReplies(postId: string): Promise<ForumReply[]> {
  const q = query(collection(db, POSTS_COL, postId, 'replies'), orderBy('createdAt', 'asc'));
  const snap = await getDocs(q);
  const replies: ForumReply[] = [];
  snap.forEach((d) => {
    replies.push({ ...(d.data() as ForumReply), id: d.id, postId });
  });
  return replies;
}

export async function addForumReply(params: {
  postId: string;
  authorId: string;
  authorName: string;
  authorPhoto?: string;
  body: string;
}): Promise<ForumReply> {
  const now = new Date().toISOString();
  const payload = sanitizeFirestoreData({
    postId: params.postId,
    authorId: params.authorId,
    authorName: params.authorName,
    authorPhoto: params.authorPhoto || null,
    body: params.body.trim(),
    helpfulCount: 0,
    helpfulBy: [],
    isAccepted: false,
    createdAt: now,
    updatedAt: now,
  });

  const replyRef = await addDoc(collection(db, POSTS_COL, params.postId, 'replies'), payload);
  await updateDoc(doc(db, POSTS_COL, params.postId), {
    repliesCount: increment(1),
    updatedAt: now,
  });

  return {
    ...(payload as Omit<ForumReply, 'id'>),
    id: replyRef.id,
    postId: params.postId,
  };
}

export async function toggleReplyHelpful(
  postId: string,
  replyId: string,
  userId: string,
  alreadyHelpful: boolean
): Promise<void> {
  const ref = doc(db, POSTS_COL, postId, 'replies', replyId);
  await updateDoc(ref, {
    helpfulBy: alreadyHelpful ? arrayRemove(userId) : arrayUnion(userId),
    helpfulCount: increment(alreadyHelpful ? -1 : 1),
    updatedAt: new Date().toISOString(),
  });
}

export async function markForumPostResolved(
  postId: string,
  replyId: string,
  resolved = true
): Promise<void> {
  const now = new Date().toISOString();
  await updateDoc(doc(db, POSTS_COL, postId), {
    resolved,
    acceptedReplyId: resolved ? replyId : null,
    updatedAt: now,
  });
  await updateDoc(doc(db, POSTS_COL, postId, 'replies', replyId), {
    isAccepted: resolved,
    updatedAt: now,
  }).catch(() => {});
}

export async function reportForumPost(params: {
  postId: string;
  postTitle: string;
  reporterId: string;
  reporterName: string;
  reason: string;
}): Promise<void> {
  const reportId = `rep_forum_${params.postId}_${Date.now()}`;
  const now = new Date().toISOString();
  await setDoc(doc(db, 'reports', reportId), sanitizeFirestoreData({
    id: reportId,
    reporterId: params.reporterId,
    reporterName: params.reporterName,
    targetType: 'chat',
    targetId: params.postId,
    targetName: params.postTitle,
    type: 'inappropriate_content',
    category: 'violation',
    subject: `بلاغ على منشور في المنتدى: ${params.postTitle}`,
    reason: params.reason.trim() || 'محتوى غير مناسب',
    status: 'open',
    priority: 'normal',
    createdAt: now,
    updatedAt: now,
  }));
}

export async function deleteForumPost(postId: string): Promise<void> {
  const ref = doc(db, POSTS_COL, postId);
  await deleteDoc(ref);
}
