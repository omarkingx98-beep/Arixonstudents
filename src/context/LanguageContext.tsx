import React, { createContext, useContext, useState, useEffect } from 'react';
import type { Language } from '../types';

const TRANSLATIONS: Record<string, { ar: string; en: string }> = {
  // Brand & Nav
  'app.name': { ar: 'Arixon | أريكسون', en: 'Arixon' },
  'app.tagline': { ar: 'منصة توجيهي 2009 الذكية', en: 'Tawjihi 2009 Smart Platform' },
  'nav.home': { ar: 'الرئيسية', en: 'Home' },
  'nav.exams': { ar: 'الامتحانات', en: 'Exams' },
  'nav.community': { ar: 'المنتدى', en: 'Forum' },
  'nav.challenges': { ar: 'التحديات والدوري', en: 'Challenges' },
  'nav.study_plan': { ar: 'خطة الدراسة', en: 'Study Plan' },
  'nav.leaderboard': { ar: 'لوحة الصدارة', en: 'Leaderboard' },
  'nav.profile': { ar: 'الملف الشخصي', en: 'Profile' },
  'nav.friends': { ar: 'الأصدقاء والرسائل', en: 'Friends & Chat' },
  'nav.settings': { ar: 'الإعدادات', en: 'Settings' },
  'nav.install': { ar: 'تثبيت التطبيق', en: 'Install App' },
  'nav.logout': { ar: 'تسجيل الخروج', en: 'Sign Out' },
  // Common Actions
  'action.start_exam': { ar: 'ابدأ الامتحان', en: 'Start Exam' },
  'action.resume_exam': { ar: 'استئناف الامتحان', en: 'Resume Exam' },
  'action.view_results': { ar: 'عرض النتيجة والمراجعة', en: 'View Results & Review' },
  'action.download_offline': { ar: 'تنزيل للحل بدون إنترنت', en: 'Download Offline' },
  'action.downloaded': { ar: 'محفوظ بدون إنترنت', en: 'Saved Offline' },
  'action.sync_now': { ar: 'مزامنة الآن', en: 'Sync Now' },
  'action.back': { ar: 'رجوع', en: 'Back' },
  'action.save': { ar: 'حفظ', en: 'Save' },
  'action.cancel': { ar: 'إلغاء', en: 'Cancel' },
  'action.search': { ar: 'بحث...', en: 'Search...' },
  // Labels & Stats
  'stats.points': { ar: 'نقطة', en: 'pts' },
  'stats.rank': { ar: 'المركز', en: 'Rank' },
  'stats.accuracy': { ar: 'الدقة', en: 'Accuracy' },
  'stats.exams_completed': { ar: 'امتحانات مكتملة', en: 'Completed Exams' },
  'stats.streak': { ar: 'سلسلة الأيام', en: 'Day Streak' },
  'exam.one_attempt_rule': { ar: 'محاولة واحدة فقط لكل امتحان رسمي', en: 'One official attempt only per exam' },
  'settings.language': { ar: 'اللغة / Language', en: 'Language / اللغة' },
  'settings.theme': { ar: 'المظهر', en: 'Theme' },
  'settings.light': { ar: 'نهاري فاتح', en: 'Light' },
  'settings.dark': { ar: 'ليلي داكن', en: 'Dark' },
};

interface LanguageContextType {
  language: Language;
  dir: 'rtl' | 'ltr';
  setLanguage: (lang: Language) => void;
  toggleLanguage: () => void;
  t: (key: string, fallback?: string) => string;
}

const LanguageContext = createContext<LanguageContextType | undefined>(undefined);

const STORAGE_KEY = 'arixon_language';

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [language, setLanguageState] = useState<Language>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved === 'en' || saved === 'ar') return saved;
    }
    return 'ar';
  });

  const dir: 'rtl' | 'ltr' = language === 'ar' ? 'rtl' : 'ltr';

  useEffect(() => {
    const root = document.documentElement;
    root.lang = language;
    root.dir = dir;
    try {
      localStorage.setItem(STORAGE_KEY, language);
    } catch {}
  }, [language, dir]);

  const setLanguage = (lang: Language) => setLanguageState(lang);
  const toggleLanguage = () => setLanguageState((prev) => (prev === 'ar' ? 'en' : 'ar'));

  const t = (key: string, fallback?: string): string => {
    const entry = TRANSLATIONS[key];
    if (entry) return entry[language];
    return fallback ?? key;
  };

  return (
    <LanguageContext.Provider value={{ language, dir, setLanguage, toggleLanguage, t }}>
      {children}
    </LanguageContext.Provider>
  );
};

export function useLanguage() {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    return {
      language: 'ar' as Language,
      dir: 'rtl' as const,
      setLanguage: () => {},
      toggleLanguage: () => {},
      t: (key: string, fallback?: string) => TRANSLATIONS[key]?.ar || fallback || key,
    };
  }
  return ctx;
}
