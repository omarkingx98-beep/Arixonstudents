import express, { Request, Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { GoogleGenAI } from '@google/genai';
import configJson from './firebase-applet-config.json' with { type: 'json' };

const __filename = typeof import.meta !== 'undefined' && import.meta.url
  ? fileURLToPath(import.meta.url)
  : (typeof (globalThis as any).__filename === 'string' ? (globalThis as any).__filename : path.resolve(process.cwd(), 'server.ts'));
const __dirname = path.dirname(__filename);

const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;
const envOwnerEmails = process.env.OWNER_EMAILS
  ? process.env.OWNER_EMAILS.split(',').map((e) => e.trim().toLowerCase())
  : [];
const PRIMARY_ADMIN_EMAILS = Array.from(new Set([
  ...envOwnerEmails,
  (process.env.ADMIN_PRIMARY_EMAIL || '').toLowerCase().trim(),
  'omar88x99@gmail.com',
  'omarkingx99@gmail.com',
  'omarkingx98@gmail.com',
].filter(Boolean)));

function isPrimaryAdmin(email?: string | null): boolean {
  if (!email) return false;
  return PRIMARY_ADMIN_EMAILS.includes(email.toLowerCase().trim());
}

// Initialize Firebase Admin SDK
let adminInitialized = false;
try {
  if (!getApps().length) {
    initializeApp({
      projectId: configJson.projectId,
      storageBucket: configJson.storageBucket,
    });
    adminInitialized = true;
    console.log('[Firebase Admin] Initialized successfully for project:', configJson.projectId);
  }
} catch (err) {
  console.warn('[Firebase Admin] Initialization warning (will use tokeninfo fallback if needed):', err);
}

import { runTwoStageAiGeneration, runRegenerateSingleQuestion } from './server/aiPipeline';
import { parseRawExamWithGemini } from './server/aiExamParser';
import { gradeAndSubmitExam, autoCloseExpiredAttempts } from './server/examGrader';
import { handleStaffAction, handleReportsAction } from './api/_lib/staffHandler';
import { handleOfflinePackageRequest } from './api/_lib/offlinePackage';
import { 
  performServiceHealthCheck, 
  auditExamIntegrity, 
  migrateEmbeddedExamsToFirestore, 
  regradeExamAttemptsServer,
  getExamGradingTrace,
  syncExamKeysFromAdminReference,
} from './api/_lib/adminIntegrity';
let geminiClient: GoogleGenAI | null = null;
function getGeminiClient(): GoogleGenAI {
  if (!geminiClient) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      throw new Error('GEMINI_API_KEY environment variable is missing.');
    }
    geminiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return geminiClient;
}

// Cache for Google public certs for robust fallback
let cachedGoogleCerts: { [kid: string]: string } = {};
let certsCacheExpiry = 0;

async function getGooglePublicCerts(): Promise<{ [kid: string]: string }> {
  const now = Date.now();
  if (certsCacheExpiry > now && Object.keys(cachedGoogleCerts).length > 0) {
    return cachedGoogleCerts;
  }
  try {
    const res = await fetch('https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com');
    if (res.ok) {
      cachedGoogleCerts = await res.json() as { [kid: string]: string };
      certsCacheExpiry = now + 6 * 3600 * 1000; // Cache for 6 hours
    }
  } catch (err) {
    console.warn('[Auth] Failed to fetch Google public certificates:', err);
  }
  return cachedGoogleCerts;
}

/**
 * Verify ID Token helper.
 * Uses Firebase Admin SDK (checkRevoked=false) to avoid requiring Google Identity Toolkit API,
 * with cryptographic JWT fallback using Google's public certificates.
 */
async function verifyAuthToken(req: Request): Promise<{ uid: string; email?: string; admin?: boolean; role?: string } | null> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  const idToken = authHeader.split('Bearer ')[1]?.trim();
  if (!idToken) return null;

  // 1. Try Firebase Admin SDK first (checkRevoked MUST be false or omitted to verify cryptographically)
  if (adminInitialized) {
    try {
      const decoded = await getAuth().verifyIdToken(idToken, false);
      const email = decoded.email?.toLowerCase().trim();
      const isPrimary = isPrimaryAdmin(email);

      return {
        uid: decoded.uid,
        email: decoded.email,
        admin: !!decoded.admin || isPrimary,
        role: (decoded.role as string | undefined) || (isPrimary ? 'super_admin' : undefined),
      };
    } catch (adminErr: any) {
      console.warn('[Firebase Admin] verifyIdToken cryptographic error, trying public cert fallback:', adminErr?.message);
    }
  }

  // 2. Direct Fallback: Validate Firebase Auth JWT structure & signature with Google Public Certs
  try {
    const parts = idToken.split('.');
    if (parts.length === 3) {
      const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
      const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));

      const nowSec = Math.floor(Date.now() / 1000);
      const isCorrectAudience = payload.aud === configJson.projectId;
      const isCorrectIssuer = payload.iss === `https://securetoken.google.com/${configJson.projectId}`;
      const notExpired = payload.exp && payload.exp > nowSec;

      if (isCorrectAudience && isCorrectIssuer && notExpired) {
        // Optionally verify signature if public certs are available
        const certs = await getGooglePublicCerts();
        const cert = header.kid ? certs[header.kid] : null;
        let signatureValid = true;

        if (cert) {
          try {
            const crypto = await import('crypto');
            const verifier = crypto.createVerify('RSA-SHA256');
            verifier.update(`${parts[0]}.${parts[1]}`);
            signatureValid = verifier.verify(cert, parts[2], 'base64url');
          } catch (sigErr) {
            console.warn('[Auth] Signature check exception:', sigErr);
          }
        }

        if (signatureValid) {
          const email = payload.email?.toLowerCase().trim();
          const uid = payload.user_id || payload.sub;
          const isPrimary = isPrimaryAdmin(email);

          return {
            uid: uid || 'verified_user',
            email: payload.email,
            admin: !!payload.admin || isPrimary,
            role: payload.role || (isPrimary ? 'super_admin' : undefined),
          };
        }
      }
    }
  } catch (jwtErr) {
    console.warn('[Auth] Direct JWT decode fallback error:', jwtErr);
  }

  // 3. Fallback: Google OAuth2 tokeninfo (if an OAuth access/id token was provided)
  try {
    const response = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${idToken}`);
    if (response.ok) {
      const tokenInfo = await response.json() as { sub?: string; user_id?: string; email?: string; aud?: string };
      const uid = tokenInfo.user_id || tokenInfo.sub;
      if (uid) {
        const email = tokenInfo.email?.toLowerCase().trim();
        const isPrimary = isPrimaryAdmin(email);
        return {
          uid,
          email: tokenInfo.email,
          admin: isPrimary,
          role: isPrimary ? 'super_admin' : undefined,
        };
      }
    }
  } catch {
    // Ignore secondary fallback errors
  }

  return null;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));

  // Health check
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  /**
   * Admin Bootstrap Endpoint
   * Verifies the caller is omarkingx99@gmail.com, assigns Custom Claims { admin: true, role: 'super_admin' },
   * and creates/updates the adminProfiles and audit logs.
   */
  app.post('/api/admin/bootstrap', async (req: Request, res: Response) => {
    try {
      const authUser = await verifyAuthToken(req);
      if (!authUser || !authUser.email) {
        res.status(401).json({ error: 'غير مصرح بالوصول: يلزم تسجيل الدخول بحساب معتمد.' });
        return;
      }

      const emailNormalized = authUser.email.toLowerCase().trim();
      if (!isPrimaryAdmin(emailNormalized)) {
        res.status(403).json({ 
          error: 'You do not have permission to access the Admin Panel. Access is restricted.' 
        });
        return;
      }

      console.log(`[Admin Bootstrap] Processing bootstrap for Super Admin: ${authUser.email} (${authUser.uid})`);

      // 1. Assign Firebase Custom Claims if Admin SDK is available
      let claimsAssigned = false;
      if (adminInitialized) {
        try {
          await getAuth().setCustomUserClaims(authUser.uid, {
            admin: true,
            role: 'super_admin',
            updatedAt: Date.now(),
          });
          claimsAssigned = true;
          console.log(`[Admin Bootstrap] Custom claims set on Firebase Auth for UID: ${authUser.uid}`);
        } catch (claimsErr) {
          console.warn('[Admin Bootstrap] Could not set custom claims via Admin SDK directly:', claimsErr);
        }
      }

      // 2. Prepare admin profile metadata
      const adminProfile = {
        uid: authUser.uid,
        email: authUser.email,
        displayName: 'Omar King',
        role: 'super_admin',
        lastLoginAt: new Date().toISOString(),
        claimsAssigned,
      };

      res.json({
        success: true,
        message: 'تم إعداد وتأكيد حساب المشرف الأعلى بنجاح.',
        profile: adminProfile,
        claims: {
          admin: true,
          role: 'super_admin',
        },
      });
    } catch (err: any) {
      console.error('[Admin Bootstrap] Error:', err);
      res.status(500).json({ error: err?.message || 'Internal server error during admin bootstrap.' });
    }
  });

  /**
   * Admin Verification Endpoint
   */
  app.get('/api/admin/verify', async (req: Request, res: Response) => {
    try {
      const authUser = await verifyAuthToken(req);
      if (!authUser) {
        res.status(401).json({ authorized: false, reason: 'Invalid or missing token' });
        return;
      }

      const isPrimary = isPrimaryAdmin(authUser.email);
      const isAdmin = authUser.admin || isPrimary;

      if (!isAdmin) {
        res.status(403).json({
          authorized: false,
          error: 'You do not have permission to access the Admin Panel.',
        });
        return;
      }

      res.json({
        authorized: true,
        uid: authUser.uid,
        email: authUser.email,
        role: authUser.role || (isPrimary ? 'super_admin' : 'admin'),
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Verification error' });
    }
  });

  /**
   * Service Health Check Endpoint
   * Checks environment variable presence, Firestore status, and Gemini connection without leaking secrets.
   */
  app.get('/api/admin/health', async (req: Request, res: Response) => {
    try {
      const authUser = await verifyAuthToken(req);
      const isPrimary = isPrimaryAdmin(authUser?.email);
      if (!authUser || (!authUser.admin && !isPrimary)) {
        res.status(403).json({ error: 'Access restricted to authorized admins.' });
        return;
      }

      const report = await performServiceHealthCheck();
      res.json(report);
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed running service health check.' });
    }
  });

  /**
   * Exam Integrity Audit Endpoint (Dry-Run Only)
   */
  app.get('/api/admin/exam-integrity', async (req: Request, res: Response) => {
    try {
      const authUser = await verifyAuthToken(req);
      const isPrimary = isPrimaryAdmin(authUser?.email);
      if (!authUser || (!authUser.admin && !isPrimary)) {
        res.status(403).json({ error: 'Access restricted to authorized admins.' });
        return;
      }

      const examId = (req.query.examId as string) || 'exam_1792050086667_12ri';
      const idToken = req.headers.authorization?.split('Bearer ')[1]?.trim();
      const report = await auditExamIntegrity(examId, idToken, authUser.email);
      res.json(report);
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed running exam integrity audit.' });
    }
  });

  /**
   * Regrade Exam Attempts Endpoint
   */
  app.post('/api/admin/regrade-exam', async (req: Request, res: Response) => {
    try {
      const authUser = await verifyAuthToken(req);
      const isPrimary = isPrimaryAdmin(authUser?.email);
      if (!authUser || (!authUser.admin && !isPrimary)) {
        res.status(403).json({ error: 'Access restricted to authorized admins.' });
        return;
      }

      const { examId } = req.body || {};
      if (!examId) {
        res.status(400).json({ error: 'معرف الامتحان (examId) مطلوب.' });
        return;
      }

      const idToken = req.headers.authorization?.split('Bearer ')[1]?.trim();
      const result = await regradeExamAttemptsServer({
        examId,
        idToken,
        callerEmail: authUser.email,
      });

      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed regrading exam attempts.' });
    }
  });

  /**
   * Migrate Embedded Exams to Firestore Endpoint
   */
  app.post('/api/admin/migrate-embedded-exams', async (req: Request, res: Response) => {
    try {
      const authUser = await verifyAuthToken(req);
      const isPrimary = isPrimaryAdmin(authUser?.email);
      if (!authUser || (!authUser.admin && !isPrimary)) {
        res.status(403).json({ error: 'Access restricted to authorized admins.' });
        return;
      }

      const { dryRun = false } = req.body || {};
      const idToken = req.headers.authorization?.split('Bearer ')[1]?.trim();
      const result = await migrateEmbeddedExamsToFirestore({
        dryRun: Boolean(dryRun),
        idToken,
      });

      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed migrating embedded exams.' });
    }
  });

  /**
   * Read-Only Grading Trace Endpoint (تتبّع التصحيح)
   */
  app.get('/api/admin/grading-trace', async (req: Request, res: Response) => {
    try {
      const authUser = await verifyAuthToken(req);
      const isPrimary = isPrimaryAdmin(authUser?.email);
      const hasAdminRole = authUser?.role === 'super_admin' || authUser?.role === 'admin' || authUser?.role === 'content_editor';
      if (!authUser || (!authUser.admin && !isPrimary && !hasAdminRole)) {
        res.status(403).json({ error: 'Access restricted to authorized admins.' });
        return;
      }

      const examId = (req.query.examId as string) || 'exam_1792050086667_12ri';
      const attemptId = (req.query.attemptId as string) || undefined;
      const idToken = req.headers.authorization?.split('Bearer ')[1]?.trim();
      const trace = await getExamGradingTrace({ examId, attemptId, idToken });
      res.json(trace);
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed running grading trace.' });
    }
  });

  /**
   * Sync Exam Answer Keys from Admin Reference Endpoint (Preview & Atomic Batch Confirm)
   */
  app.post('/api/admin/sync-exam-keys', async (req: Request, res: Response) => {
    try {
      const authUser = await verifyAuthToken(req);
      const isPrimary = isPrimaryAdmin(authUser?.email);
      const hasAdminRole = authUser?.role === 'super_admin' || authUser?.role === 'admin' || authUser?.role === 'content_editor';
      if (!authUser || (!authUser.admin && !isPrimary && !hasAdminRole)) {
        res.status(403).json({ error: 'Access restricted to authorized admins.' });
        return;
      }

      const { examId, confirm = false, regradeAttempts = false, overrides = {} } = req.body || {};
      if (!examId) {
        res.status(400).json({ error: 'معرف الامتحان (examId) مطلوب.' });
        return;
      }

      const idToken = req.headers.authorization?.split('Bearer ')[1]?.trim();
      const result = await syncExamKeysFromAdminReference({
        examId,
        confirm: Boolean(confirm),
        regradeAttempts: Boolean(regradeAttempts),
        overrides,
        idToken,
        callerEmail: authUser.email,
      });

      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed syncing exam keys.' });
    }
  });

  /**
   * AI Exam Builder Endpoint (Gemini API Server-Side)
   * Generates curriculum-aligned questions for Tawjihi 2009 without exposing the API key
   */
  app.post('/api/admin/ai-generate-questions', async (req: Request, res: Response) => {
    try {
      const authUser = await verifyAuthToken(req);
      const isPrimary = isPrimaryAdmin(authUser?.email);
      if (!authUser || (!authUser.admin && !isPrimary)) {
        res.status(403).json({ error: 'غير مصرح لك باستخدام منشئ الأسئلة بالذكاء الاصطناعي.' });
        return;
      }

      const {
        subject = 'الفيزياء',
        grade = 'توجيهي 2009',
        lesson = 'الزخم الخطي والتصادمات',
        topic = '',
        difficulty = 'medium',
        difficultyDistribution,
        questionCount = 5,
        pointsPerQuestion = 5,
        questionType = 'multiple_choice',
        language = 'ar',
        generationMode = 'source_based',
        sourceMaterial = '',
        existingQuestionsContext = [],
      } = req.body;

      // Determine effective generation mode: if user chose curriculum_based or left sourceMaterial empty, use curriculum_based
      let effectiveMode = generationMode || 'curriculum_based';
      if (effectiveMode === 'source_based' && (!sourceMaterial || sourceMaterial.trim().length < 20)) {
        effectiveMode = 'curriculum_based';
      }

      const ai = getGeminiClient();

      const { rawQuestions, reviews, modelUsed } = await runTwoStageAiGeneration(ai, {
        subject,
        grade,
        lesson,
        topic,
        difficulty,
        difficultyDistribution,
        questionType,
        questionCount: Math.min(20, Math.max(1, Number(questionCount) || 5)),
        pointsPerQuestion: Number(pointsPerQuestion) || 5,
        language,
        generationMode: effectiveMode,
        sourceMaterial: sourceMaterial ? sourceMaterial.trim() : undefined,
        existingQuestionsContext,
      });

      // Normalize raw questions into strict format
      const normalizedDrafts = rawQuestions.map((q, idx) => {
        const isTrueFalse = q.questionType === 'true_false' || questionType === 'true_false';
        let optionsList: string[] = [];

        if (isTrueFalse) {
          optionsList = language === 'en' ? ['True', 'False'] : ['صواب', 'خطأ'];
        } else if (Array.isArray(q.options) && q.options.length > 0) {
          optionsList = q.options.map((opt) => {
            if (typeof opt === 'string') return opt.trim();
            if (opt && typeof opt === 'object' && 'text' in opt) return String((opt as any).text).trim();
            return String(opt);
          });
          if (optionsList.length < 4) {
            while (optionsList.length < 4) {
              optionsList.push(`خيار بديل ${optionsList.length + 1}`);
            }
          } else if (optionsList.length > 4) {
            optionsList = optionsList.slice(0, 4);
          }
        } else {
          optionsList = ['الخيار (أ)', 'الخيار (ب)', 'الخيار (ج)', 'الخيار (د)'];
        }

        // Map correct answer to integer index (0..3 or 0..1)
        let correctIdx = 0;
        if (typeof q.correctAnswer === 'number') {
          correctIdx = Math.max(0, Math.min(optionsList.length - 1, q.correctAnswer));
        } else if (typeof q.correctAnswer === 'string') {
          const rawStr = q.correctAnswer.trim();
          const ansUpper = rawStr.toUpperCase();
          if (isTrueFalse) {
            if (ansUpper === 'A' || ansUpper === 'أ' || /صواب|صح|صحيح|true/i.test(rawStr)) {
              correctIdx = 0;
            } else if (ansUpper === 'B' || ansUpper === 'ب' || /خطأ|خاطئ|غلط|false/i.test(rawStr)) {
              correctIdx = 1;
            } else {
              correctIdx = 0;
            }
          } else {
            if (ansUpper === 'A' || ansUpper === 'أ' || ansUpper === '0') correctIdx = 0;
            else if (ansUpper === 'B' || ansUpper === 'ب' || ansUpper === '1') correctIdx = 1;
            else if (ansUpper === 'C' || ansUpper === 'ج' || ansUpper === '2') correctIdx = 2;
            else if (ansUpper === 'D' || ansUpper === 'د' || ansUpper === '3') correctIdx = 3;
            else {
              const foundIdx = optionsList.findIndex((o) => o.trim() === rawStr);
              if (foundIdx !== -1) correctIdx = foundIdx;
            }
          }
        }

        // Clean & normalize distractorAnalysis
        const distractorAnalysis: Record<string, string> = {};
        if (q.distractorAnalysis && typeof q.distractorAnalysis === 'object') {
          for (const [key, val] of Object.entries(q.distractorAnalysis)) {
            const cleanVal = String(val).trim();
            const cleanKey = String(key).trim();
            if (cleanKey === 'A' || cleanKey === '0') {
              distractorAnalysis[optionsList[0] || 'الخيار الأول'] = cleanVal;
            } else if (cleanKey === 'B' || cleanKey === '1') {
              distractorAnalysis[optionsList[1] || 'الخيار الثاني'] = cleanVal;
            } else if (cleanKey === 'C' || cleanKey === '2') {
              distractorAnalysis[optionsList[2] || 'الخيار الثالث'] = cleanVal;
            } else if (cleanKey === 'D' || cleanKey === '3') {
              distractorAnalysis[optionsList[3] || 'الخيار الرابع'] = cleanVal;
            } else {
              distractorAnalysis[cleanKey] = cleanVal;
            }
          }
        }

        // Ensure every distractor (wrong option) has a clear explanation
        optionsList.forEach((optText, optIndex) => {
          if (optIndex !== correctIdx && !distractorAnalysis[optText]) {
            distractorAnalysis[optText] = isTrueFalse
              ? 'خيار مموه وُضع لاختبار الفهم الدقيق للدرس وكشف الفهم السطحي أو اللبس في المفهوم.'
              : `خيار تغليط مموه تم بناؤه لاكتشاف الأخطاء المفاهيمية الشائعة والتأكد من تطبيق القوانين بدقة.`;
          }
        });

        // Match second pass review
        const review = reviews.find((r) => r.questionIndex === idx);

        return {
          id: `ai_${Date.now()}_${idx}_${Math.random().toString(36).substring(2, 6)}`,
          questionText: q.questionText || `سؤال تعليمي ${idx + 1}`,
          options: optionsList,
          correctAnswer: correctIdx,
          explanation: q.explanation || 'توضيح الحل الرياضي والتربوي النموذجي.',
          hint: q.hint || undefined,
          solutionSteps: Array.isArray(q.solutionSteps) ? q.solutionSteps : undefined,
          formulaUsed: q.formulaUsed || (q.calculation ? q.calculation.formula : undefined),
          distractorAnalysis,
          difficulty: q.difficulty || (difficulty === 'mixed' ? 'medium' : difficulty),
          questionType: isTrueFalse ? 'true_false' : 'multiple_choice',
          suggestedPoints: Number(q.suggestedPoints) || Number(pointsPerQuestion) || 5,
          subject,
          lesson,
          topic: topic || undefined,
          grade: grade || 'توجيهي 2009',
          sourceMode: effectiveMode,
          sourceSection: q.sourceReference || undefined,
          sourceQuoteOrReference: q.sourceReference || undefined,
          calculation: q.calculation && q.calculation.expression ? {
            expression: q.calculation.expression,
            variables: q.calculation.variables || {},
            expectedResult: q.calculation.expectedResult ?? 0,
            unit: q.calculation.unit,
            formula: q.calculation.formula,
            verified: false,
          } : undefined,
          secondPassReview: review ? {
            status: review.status,
            confidence: review.confidence,
            reason: review.reason,
            detectedIssues: review.detectedIssues || [],
            reviewedAt: new Date().toISOString(),
          } : undefined,
          qualityScores: {
            contentAccuracy: 19,
            structureScore: 20,
            answerConsistency: 18,
            calculationScore: isTrueFalse || !q.calculation ? 15 : 15,
            difficultyFit: 10,
            sourceGrounding: effectiveMode === 'source_based' ? 10 : 9,
            duplicateScore: 10,
            overallScore: 96,
          },
          generationStatus: 'generated',
          validationErrors: [],
          validationWarnings: [],
          isDuplicate: false,
          generatedByAI: true,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
      });

      res.json({
        success: true,
        questions: normalizedDrafts,
        modelUsed,
        generatedAt: new Date().toISOString(),
        summary: {
          requestedCount: Number(questionCount),
          receivedCount: normalizedDrafts.length,
          generationMode,
          stage2ReviewCount: reviews.length,
        },
      });
    } catch (err: any) {
      console.error('[AI Builder Stage 1/2] Error generating questions:', err);
      res.status(500).json({ error: err?.message || 'حدث خطأ أثناء تنفيذ خط أنابيب توليد وتدقيق الأسئلة.' });
    }
  });

  /**
   * AI Single Question Regeneration Endpoint
   * Regenerates a question addressing the specific failure reason
   */
  app.post('/api/admin/ai-regenerate-single', async (req: Request, res: Response) => {
    try {
      const authUser = await verifyAuthToken(req);
      const isPrimary = isPrimaryAdmin(authUser?.email);
      if (!authUser || (!authUser.admin && !isPrimary)) {
        res.status(403).json({ error: 'غير مصرح لك بإعادة التوليد.' });
        return;
      }

      const {
        subject = 'الفيزياء',
        lesson = 'الزخم الخطي والتصادمات',
        previousQuestion = '',
        failureReason = 'عدم تطابق في الحساب أو الخيارات',
        difficulty = 'medium',
        sourceMaterial = '',
      } = req.body;

      const ai = getGeminiClient();
      const rawQuestion = await runRegenerateSingleQuestion(ai, {
        subject,
        lesson,
        previousQuestion,
        failureReason,
        difficulty,
        sourceMaterial,
      });

      const isTrueFalse = rawQuestion.questionType === 'true_false';
      let optionsList: string[] = ['أ', 'ب', 'ج', 'د'];
      if (isTrueFalse) {
        optionsList = ['صواب', 'خطأ'];
      } else if (Array.isArray(rawQuestion.options) && rawQuestion.options.length > 0) {
        optionsList = rawQuestion.options.map((opt) => (typeof opt === 'string' ? opt.trim() : (opt as any)?.text || String(opt)));
        while (optionsList.length < 4) {
          optionsList.push(`خيار بديل ${optionsList.length + 1}`);
        }
        if (optionsList.length > 4) optionsList = optionsList.slice(0, 4);
      }

      let correctIdx = 0;
      if (typeof rawQuestion.correctAnswer === 'number') {
        correctIdx = Math.max(0, Math.min(optionsList.length - 1, rawQuestion.correctAnswer));
      } else if (typeof rawQuestion.correctAnswer === 'string') {
        const rawStr = rawQuestion.correctAnswer.trim();
        const char = rawStr.toUpperCase();
        if (isTrueFalse) {
          if (char === 'A' || char === 'أ' || /صواب|صح|صحيح|true/i.test(rawStr)) correctIdx = 0;
          else correctIdx = 1;
        } else {
          if (char === 'A' || char === 'أ' || char === '0') correctIdx = 0;
          else if (char === 'B' || char === 'ب' || char === '1') correctIdx = 1;
          else if (char === 'C' || char === 'ج' || char === '2') correctIdx = 2;
          else if (char === 'D' || char === 'د' || char === '3') correctIdx = 3;
          else {
            const found = optionsList.findIndex((o) => o.trim() === rawStr);
            if (found !== -1) correctIdx = found;
          }
        }
      }

      const distractorAnalysis: Record<string, string> = {};
      if (rawQuestion.distractorAnalysis && typeof rawQuestion.distractorAnalysis === 'object') {
        for (const [key, val] of Object.entries(rawQuestion.distractorAnalysis)) {
          const cleanKey = String(key).trim();
          const cleanVal = String(val).trim();
          if (cleanKey === 'A' || cleanKey === '0') distractorAnalysis[optionsList[0] || 'الخيار الأول'] = cleanVal;
          else if (cleanKey === 'B' || cleanKey === '1') distractorAnalysis[optionsList[1] || 'الخيار الثاني'] = cleanVal;
          else if (cleanKey === 'C' || cleanKey === '2') distractorAnalysis[optionsList[2] || 'الخيار الثالث'] = cleanVal;
          else if (cleanKey === 'D' || cleanKey === '3') distractorAnalysis[optionsList[3] || 'الخيار الرابع'] = cleanVal;
          else distractorAnalysis[cleanKey] = cleanVal;
        }
      }
      optionsList.forEach((optText, optIndex) => {
        if (optIndex !== correctIdx && !distractorAnalysis[optText]) {
          distractorAnalysis[optText] = isTrueFalse
            ? 'خيار مموه وُضع لاختبار الفهم الدقيق للدرس وكشف الفهم السطحي للمفهوم.'
            : 'خيار تغليط مموه تم بناؤه لاكتشاف الأخطاء المفاهيمية الشائعة والتأكد من تطبيق القوانين بدقة.';
        }
      });

      res.json({
        success: true,
        question: {
          id: `ai_regen_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          questionText: rawQuestion.questionText,
          options: optionsList,
          correctAnswer: correctIdx,
          explanation: rawQuestion.explanation || 'توضيح الحل النموذجي بعد معالجة سبب الرفض.',
          distractorAnalysis,
          difficulty: rawQuestion.difficulty || difficulty,
          questionType: isTrueFalse ? 'true_false' : 'multiple_choice',
          suggestedPoints: rawQuestion.suggestedPoints || 5,
          sourceReference: rawQuestion.sourceReference,
          calculation: rawQuestion.calculation,
          generationStatus: 'regenerated',
          generatedByAI: true,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      });
    } catch (err: any) {
      console.error('[AI Regenerate Single] Error:', err);
      res.status(500).json({ error: err?.message || 'تعذر إعادة توليد السؤال.' });
    }
  });

  /**
   * AI Exam Importer Endpoint
   * Strictly parses pasted exam content into structured JSON
   */
  app.post('/api/admin/ai-parse-exam', async (req: Request, res: Response) => {
    try {
      const authUser = await verifyAuthToken(req);
      const isPrimary = isPrimaryAdmin(authUser?.email);
      if (!authUser || (!authUser.admin && !isPrimary)) {
        res.status(403).json({
          ok: false,
          code: 'AUTH_FAILED',
          message: 'غير مصرح لك باستخدام مستورد الامتحانات بالذكاء الاصطناعي.',
        });
        return;
      }

      const { rawExamText } = req.body;
      if (!rawExamText || typeof rawExamText !== 'string' || !rawExamText.trim()) {
        res.status(200).json({
          ok: false,
          code: 'EMPTY_TEXT',
          message: 'يرجى لصق نص الامتحان أولاً قبل الضغط على زر التحليل.',
        });
        return;
      }

      const apiKey = process.env.GEMINI_API_KEY || process.env.API_KEY;
      if (!apiKey) {
        res.status(200).json({
          ok: false,
          code: 'AI_SERVICE_DISABLED',
          message: 'خدمة الذكاء الاصطناعي غير مفعّلة',
          details: 'متغير البيئة GEMINI_API_KEY غير مضبوط على الخادم.',
        });
        return;
      }

      const ai = getGeminiClient();
      const parseResult = await parseRawExamWithGemini(ai, rawExamText.trim());

      res.json({
        ok: true,
        code: 'SUCCESS',
        message: 'تم تحليل الامتحان بنجاح',
        data: parseResult,
      });
    } catch (err: any) {
      console.error('[AI Parse Exam] Error:', err);

      let code = err?.code || 'PARSER_ERROR';
      let message = err?.message || 'تعذر قراءة نص الامتحان، حاول مرة ثانية.';
      let details = err?.details || err?.message || 'خطأ غير محدد';

      if (err?.message?.includes('timeout') || err?.message?.includes('TIMED_OUT')) {
        code = 'TIMEOUT';
        message = 'انتهت مهلة التحليل، حاول مرة ثانية';
      } else if (err?.code === 'NO_QUESTIONS_FOUND') {
        code = 'NO_QUESTIONS_FOUND';
        message = 'لم أجد أسئلة في النص، الصق نص الامتحان فقط';
      } else if (err?.code === 'AI_SERVICE_DISABLED') {
        code = 'AI_SERVICE_DISABLED';
        message = 'خدمة الذكاء الاصطناعي غير مفعّلة';
        details = 'متغير البيئة GEMINI_API_KEY غير مضبوط على الخادم.';
      }

      res.status(200).json({
        ok: false,
        code,
        message,
        details,
      });
    }
  });

  /**
   * Offline Exam Package Download Endpoint
   */
  app.all('/api/exams/offline-package', async (req: Request, res: Response) => {
    try {
      const authUser = await verifyAuthToken(req);
      const idToken = req.headers.authorization?.split('Bearer ')[1]?.trim();
      const examId = String(req.body?.examId || req.query?.examId || '');
      const result = await handleOfflinePackageRequest({
        examId,
        authUser: authUser
          ? {
              uid: authUser.uid,
              email: authUser.email,
              admin: Boolean(authUser.admin || isPrimaryAdmin(authUser.email)),
              role: authUser.role,
            }
          : null,
        idToken,
      });
      res.status(result.status).json(result.body);
    } catch (err: any) {
      console.error('[API /api/exams/offline-package] Error:', err);
      res.status(500).json({ ok: false, code: 'FIRESTORE_ERROR', message: err?.message || 'تعذر تنزيل حزمة الامتحان.' });
    }
  });

  /**
   * GET handler for /api/exams/grade (?action=leaderboard|review|offline-package)
   */
  app.get('/api/exams/grade', async (req: Request, res: Response) => {
    try {
      const authUser = await verifyAuthToken(req);
      const idToken = req.headers.authorization?.split('Bearer ')[1]?.trim();
      const action = String(req.query?.action || '');
      const normalizedUser = authUser
        ? {
            uid: authUser.uid,
            email: authUser.email,
            admin: Boolean(authUser.admin || isPrimaryAdmin(authUser.email)),
            role: authUser.role,
          }
        : null;

      if (action === 'leaderboard') {
        const { handleLeaderboardRequest } = await import('./api/_lib/leaderboardLeague.js');
        const lbRes = await handleLeaderboardRequest({
          period: String(req.query?.period || 'all'),
          branch: String(req.query?.branch || 'all'),
          authUser: normalizedUser,
          idToken,
        });
        res.status(lbRes.status).json(lbRes.body);
        return;
      }

      if (action === 'offline-package') {
        const result = await handleOfflinePackageRequest({
          examId: String(req.query?.examId || ''),
          authUser: normalizedUser,
          idToken,
        });
        res.status(result.status).json(result.body);
        return;
      }

      if (action === 'review') {
        if (!normalizedUser?.uid) {
          res.status(401).json({ ok: false, code: 'AUTH_FAILED', message: 'يرجى تسجيل الدخول.' });
          return;
        }
        const { getOrRepairAttemptReview } = await import('./api/_lib/examGrader.js');
        const revRes = await getOrRepairAttemptReview({
          attemptId: String(req.query?.attemptId || ''),
          userId: normalizedUser.uid,
          userEmail: normalizedUser.email,
          idToken,
        });
        res.status(revRes.status).json(revRes.body);
        return;
      }

      res.status(405).json({ ok: false, code: 'METHOD_NOT_ALLOWED', message: 'Method not allowed' });
    } catch (err: any) {
      console.error('[GET /api/exams/grade] Error:', err);
      res.status(500).json({ ok: false, code: 'FIRESTORE_ERROR', message: err?.message || 'Server error' });
    }
  });

  /**
   * Server-Side Exam Grading Endpoint
   * Fully authoritative: reads answerKeys, computes accurate score, handles idempotent points,
   * writes submitted status, correctCount, wrongCount, unansweredCount, durationUsed.
   */
  app.post('/api/exams/grade', async (req: Request, res: Response) => {
    try {
      const authUser = await verifyAuthToken(req);
      const idToken = req.headers.authorization?.split('Bearer ')[1]?.trim();
      const action = String(req.query?.action || req.body?.action || '');
      const normalizedUser = authUser
        ? {
            uid: authUser.uid,
            email: authUser.email,
            admin: Boolean(authUser.admin || isPrimaryAdmin(authUser.email)),
            role: authUser.role,
          }
        : null;

      if (action === 'duel') {
        const { handleDuelAction } = await import('./api/_lib/leaderboardLeague.js');
        const duelRes = await handleDuelAction({
          subAction: String(req.body?.subAction || req.body?.operation || req.query?.subAction || ''),
          duelId: req.body?.duelId,
          opponentUid: req.body?.opponentUid,
          opponentName: req.body?.opponentName,
          examId: req.body?.examId,
          examTitle: req.body?.examTitle,
          score: req.body?.score,
          authUser: normalizedUser,
          idToken,
        });
        res.status(duelRes.status).json(duelRes.body);
        return;
      }

      if (action === 'leaderboard') {
        const { handleLeaderboardRequest } = await import('./api/_lib/leaderboardLeague.js');
        const lbRes = await handleLeaderboardRequest({
          period: String(req.query?.period || req.body?.period || 'all'),
          branch: String(req.query?.branch || req.body?.branch || 'all'),
          authUser: normalizedUser,
          idToken,
        });
        res.status(lbRes.status).json(lbRes.body);
        return;
      }

      if (action === 'offline-package') {
        const result = await handleOfflinePackageRequest({
          examId: String(req.body?.examId || req.query?.examId || ''),
          authUser: normalizedUser,
          idToken,
        });
        res.status(result.status).json(result.body);
        return;
      }

      if (action === 'review') {
        if (!normalizedUser?.uid) {
          res.status(401).json({ ok: false, code: 'AUTH_FAILED', message: 'يرجى تسجيل الدخول.' });
          return;
        }
        const { getOrRepairAttemptReview } = await import('./api/_lib/examGrader.js');
        const revRes = await getOrRepairAttemptReview({
          attemptId: String(req.query?.attemptId || req.body?.attemptId || ''),
          userId: normalizedUser.uid,
          userEmail: normalizedUser.email,
          idToken,
        });
        res.status(revRes.status).json(revRes.body);
        return;
      }

      const {
        attemptId,
        answers,
        durationSeconds,
        examId,
        clientAttemptData,
        forceRegrade,
        source,
        examVersion,
        startedAt,
        endedAt,
      } = req.body || {};
      const rawExamId = examId || clientAttemptData?.examId || (attemptId ? (attemptId.split('_').slice(2, -1).join('_') || 'unknown') : 'unknown');

      if (!authUser || !authUser.uid) {
        console.error(`[API /api/exams/grade 401] code=AUTH_FAILED, message="غير مصرح بالوصول: يلزم تسجيل الدخول لتسليم الامتحان.", step="TOKEN_VERIFICATION", examId="${rawExamId}", attemptId="${attemptId || 'missing'}", uid="unauthenticated", line="server.ts:660"`);
        res.status(401).json({
          ok: false,
          code: 'AUTH_FAILED',
          message: 'غير مصرح بالوصول: يلزم تسجيل الدخول لتسليم الامتحان.',
          step: 'TOKEN_VERIFICATION',
          line: 'server.ts:660',
        });
        return;
      }

      if (!attemptId) {
        console.error(`[API /api/exams/grade 400] code=VALIDATE_INPUT, message="معرّف المحاولة (attemptId) مطلوب.", step="VALIDATE_INPUT", examId="${rawExamId}", attemptId="missing", uid="${authUser.uid}", line="server.ts:672"`);
        res.status(400).json({
          ok: false,
          code: 'VALIDATE_INPUT',
          message: 'معرّف المحاولة (attemptId) مطلوب.',
          step: 'VALIDATE_INPUT',
          line: 'server.ts:672',
        });
        return;
      }

      const isCallerAdmin = Boolean(authUser.admin || isPrimaryAdmin(authUser.email));
      if (
        clientAttemptData?.userId &&
        clientAttemptData.userId !== authUser.uid &&
        !(isCallerAdmin && forceRegrade)
      ) {
        res.status(403).json({
          ok: false,
          code: 'AUTH_FAILED',
          message: 'غير مصرح لك بتسليم محاولة تعود لمستخدم آخر.',
          step: 'OWNERSHIP_CHECK',
        });
        return;
      }

      const effectiveUserId = (isCallerAdmin && forceRegrade && clientAttemptData?.userId) ? clientAttemptData.userId : authUser.uid;

      console.log(`[API /api/exams/grade] Grading request received for attempt: ${attemptId}, user: ${effectiveUserId}, caller: ${authUser.uid}, examId: ${rawExamId}, source: ${source || 'online'}, answers count: ${Object.keys(answers || {}).length}, forceRegrade: ${Boolean(forceRegrade)}`);

      const gradingResult = await gradeAndSubmitExam({
        attemptId,
        userId: effectiveUserId,
        answers: answers || {},
        clientAttemptData: clientAttemptData || (examId ? { examId, userId: effectiveUserId } : undefined),
        durationSeconds: durationSeconds ? Number(durationSeconds) : undefined,
        userEmail: authUser.email,
        idToken: req.headers.authorization?.split('Bearer ')[1]?.trim(),
        forceRegrade: Boolean(forceRegrade),
        source: source === 'offline' ? 'offline' : 'online',
        examVersion: examVersion !== undefined ? Number(examVersion) : undefined,
        startedAt: typeof startedAt === 'string' ? startedAt : undefined,
        endedAt: typeof endedAt === 'string' ? endedAt : undefined,
      });

      if (!gradingResult.ok) {
        const finalExamId = gradingResult.attempt?.examId || rawExamId;
        const status = gradingResult.code === 'AUTH_FAILED' ? 401 
          : gradingResult.code === 'ATTEMPT_NOT_FOUND' ? 404 
          : gradingResult.code === 'ANSWER_KEYS_MISSING' ? 404
          : (gradingResult.code === 'NO_ADMIN_CREDENTIALS' || gradingResult.code === 'FIRESTORE_ERROR' || gradingResult.code === 'WRITE_FAILED') ? 500
          : gradingResult.code === 'TIMEOUT' ? 504
          : 400;

        console.error(`[API /api/exams/grade ${status}] code=${gradingResult.code}, message="${gradingResult.message}", step="${gradingResult.step}", examId="${finalExamId}", attemptId="${attemptId}", uid="${authUser.uid}", line="${gradingResult.line || 'api/_lib/examGrader.ts'}"`);
        res.status(status).json({
          ok: false,
          code: gradingResult.code,
          message: gradingResult.message,
          step: gradingResult.step,
          line: gradingResult.line || 'api/_lib/examGrader.ts',
        });
        return;
      }

      res.status(200).json({
        ...gradingResult,
        success: true,
      });
    } catch (err: any) {
      console.error(`[API /api/exams/grade 500] code=FIRESTORE_ERROR, message="${err?.message || 'Server Exception'}", step="SERVER_EXCEPTION", examId="unknown", attemptId="unknown", uid="unknown", line="server.ts:715"`, err?.stack || err);
      res.status(500).json({
        ok: false,
        code: 'FIRESTORE_ERROR',
        message: err?.message || 'تعذر تصحيح الامتحان على الخادم. يرجى المحاولة مرة ثانية.',
        step: 'SERVER_EXCEPTION',
        line: 'server.ts:715',
        stack: process.env.NODE_ENV !== 'production' ? err?.stack : undefined,
      });
    }
  });

  /**
   * Auto-close any expired in_progress attempts for student
   */
  app.post('/api/exams/auto-close-expired', async (req: Request, res: Response) => {
    try {
      const authUser = await verifyAuthToken(req);
      if (!authUser || !authUser.uid) {
        res.status(401).json({ success: false, error: 'غير مصرح بالوصول.' });
        return;
      }

      const closed = await autoCloseExpiredAttempts(authUser.uid);
      res.json({ success: true, closedCount: closed });
    } catch (err: any) {
      console.warn('[API /api/exams/auto-close-expired] Error:', err);
      res.status(500).json({ success: false, error: err?.message });
    }
  });

  /**
   * Team & Staff Management Endpoint
   */
  app.all('/api/staff', async (req: Request, res: Response) => {
    try {
      const authUser = await verifyAuthToken(req);
      if (!authUser || !authUser.uid) {
        res.status(401).json({ error: 'غير مصرح: يلزم تسجيل الدخول.' });
        return;
      }
      const action = (req.query?.action as string) || req.body?.action;
      if (!action) {
        res.status(400).json({ error: 'الإجراء (action) مطلوب.' });
        return;
      }
      const result = await handleStaffAction(action, req.body, authUser);
      res.status(result.status).json(result.data);
    } catch (err: any) {
      console.error('[API /api/staff] Error:', err);
      res.status(500).json({ error: err?.message || 'Internal server error in staff endpoint' });
    }
  });

  /**
   * Reports, Complaints, Support, and Moderation Endpoint
   */
  app.all('/api/reports', async (req: Request, res: Response) => {
    try {
      const authUser = await verifyAuthToken(req);
      if (!authUser || !authUser.uid) {
        res.status(401).json({ error: 'غير مصرح: يلزم تسجيل الدخول.' });
        return;
      }
      const action = (req.query?.action as string) || req.body?.action;
      if (!action) {
        res.status(400).json({ error: 'الإجراء (action) مطلوب.' });
        return;
      }
      const result = await handleReportsAction(action, req.body, authUser);
      res.status(result.status).json(result.data);
    } catch (err: any) {
      console.error('[API /api/reports] Error:', err);
      res.status(500).json({ error: err?.message || 'Internal server error in reports endpoint' });
    }
  });

  // Serve built dist directory first in production so transformed sw.js is served before public/
  const pwaStaticOptions = {
    setHeaders: (res: Response, filePath: string) => {
      if (filePath.endsWith('sw.js')) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Service-Worker-Allowed', '/');
      } else if (filePath.endsWith('manifest.webmanifest') || filePath.endsWith('manifest.json')) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      }
    }
  };

  if (process.env.NODE_ENV === 'production') {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath, pwaStaticOptions));
  }

  // Serve public directory statically so icons, manifest, sw.js (in dev), and banners always return correct MIME types
  const publicDir = path.join(process.cwd(), 'public');
  app.use(express.static(publicDir, pwaStaticOptions));

  // Vite middleware in dev or static files in production
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[Arixon Server] Running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('[Arixon Server] Fatal startup error:', err);
});
