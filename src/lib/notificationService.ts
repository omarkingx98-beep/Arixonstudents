import {
  collection,
  doc,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  onSnapshot,
  writeBatch,
  getDocs,
  limit,
} from 'firebase/firestore';
import { db, auth, sanitizeFirestoreData } from './firebase';
import type { AppNotification } from '../types';

/**
 * Subscribe to realtime notifications for the current student
 */
function isLegacyNotification(item: Partial<AppNotification>): boolean {
  const txt = `${item.title || ''} ${item.message || ''} ${item.createdAt || ''}`.toLowerCase();
  return (
    txt.includes('20 أكتوبر') ||
    txt.includes('20 اكتوبر') ||
    txt.includes('oct 20') ||
    txt.includes('october 20') ||
    txt.includes('2026-10-20') ||
    txt.includes('2025-10-20') ||
    txt.includes('إيقاف امتحان العربية الوزاري')
  );
}

export function subscribeToNotifications(
  userId: string,
  callback: (notifications: AppNotification[], unreadCount: number) => void
): () => void {
  if (!userId) {
    callback([], 0);
    return () => {};
  }

  const notifsRef = collection(db, 'notifications');
  const q = query(notifsRef, where('recipientId', '==', userId));

  return onSnapshot(
    q,
    (snapshot) => {
      const items: AppNotification[] = [];
      snapshot.forEach((d) => {
        const item = { ...d.data(), id: d.id } as AppNotification;
        if (!isLegacyNotification(item)) {
          items.push(item);
        }
      });
      items.sort((a, b) => {
        const tA = new Date(a.createdAt || 0).getTime() || 0;
        const tB = new Date(b.createdAt || 0).getTime() || 0;
        return tB - tA;
      });
      const sliced = items.slice(0, 50);
      const unread = sliced.filter((n) => !n.read).length;
      callback(sliced, unread);
    },
    (err) => {
      console.warn('[notificationService] Subscription error:', err);
      callback([], 0);
    }
  );
}

/**
 * Ensure an idempotent exam_result notification exists for a graded attempt
 */
export async function ensureExamResultNotification(params: {
  attemptId: string;
  userId: string;
  examId: string;
  examTitle: string;
  score: number;
  correctCount: number;
  totalQuestions: number;
  pointsAwarded: number;
}): Promise<void> {
  if (!params.attemptId || !params.userId) return;
  try {
    const notifId = `notif_res_${params.attemptId}`;
    await setDoc(
      doc(db, 'notifications', notifId),
      sanitizeFirestoreData({
        id: notifId,
        recipientId: params.userId,
        senderId: params.userId,
        senderName: 'نظام التصحيح الرسمي',
        type: 'exam_result',
        title: `تم اعتماد نتيجة: ${params.examTitle || 'الامتحان'}`,
        message:
          params.pointsAwarded > 0
            ? `حصلت على ${params.score}% (${params.correctCount}/${params.totalQuestions}) وأُضيف +${params.pointsAwarded} نقطة إلى رصيدك.`
            : `حصلت على ${params.score}% (${params.correctCount}/${params.totalQuestions}) في هذا الامتحان.`,
        read: false,
        createdAt: new Date().toISOString(),
        metadata: {
          examId: params.examId,
          attemptId: params.attemptId,
          score: params.score,
          pointsAwarded: params.pointsAwarded,
        },
      }),
      { merge: true }
    );
  } catch (err) {
    console.warn('[notificationService] ensureExamResultNotification notice:', err);
  }
}

/**
 * Send an in-app notification
 */
export async function sendAppNotification(
  notif: Omit<AppNotification, 'id' | 'createdAt' | 'read'> & { id?: string }
): Promise<string> {
  const notifId = notif.id || `notif_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  const now = new Date().toISOString();

  const record: AppNotification = {
    ...notif,
    id: notifId,
    read: false,
    createdAt: now,
  };

  await setDoc(doc(db, 'notifications', notifId), sanitizeFirestoreData(record));
  return notifId;
}

/**
 * Mark a single notification as read
 */
export async function markNotificationAsRead(notificationId: string): Promise<void> {
  const ref = doc(db, 'notifications', notificationId);
  await updateDoc(ref, { read: true });
}

/**
 * Mark all notifications for a student as read
 */
export async function markAllNotificationsAsRead(userId: string): Promise<void> {
  const notifsRef = collection(db, 'notifications');
  const q = query(notifsRef, where('recipientId', '==', userId), where('read', '==', false));
  const snap = await getDocs(q);

  if (snap.empty) return;

  const batch = writeBatch(db);
  snap.forEach((d) => {
    batch.update(d.ref, { read: true });
  });
  await batch.commit();
}

/**
 * Delete a notification
 */
export async function deleteNotification(notificationId: string): Promise<void> {
  await deleteDoc(doc(db, 'notifications', notificationId));
}

/**
 * Admin: Broadcast a notification to all students
 */
export async function broadcastAdminNotification(params: {
  title: string;
  message: string;
  studentIds: string[];
}): Promise<void> {
  const now = new Date().toISOString();
  const batch = writeBatch(db);

  for (const uid of params.studentIds) {
    const notifId = `notif_bc_${uid}_${Date.now()}`;
    const ref = doc(db, 'notifications', notifId);
    batch.set(ref, sanitizeFirestoreData({
      id: notifId,
      recipientId: uid,
      senderName: 'إدارة منصة أريكسون',
      type: 'admin_announcement',
      title: params.title,
      message: params.message,
      read: false,
      createdAt: now,
    }));
  }

  await batch.commit();
}
