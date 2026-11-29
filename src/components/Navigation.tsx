import React from 'react';
import { Home, BookOpen, MessageSquare, Swords, User } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import type { NavigationTab } from '../types';

interface NavigationProps {
  currentTab: NavigationTab;
  onTabChange: (tab: NavigationTab) => void;
}

export const BottomNavigation: React.FC<NavigationProps> = ({ currentTab, onTabChange }) => {
  const { t, language } = useLanguage();

  const tabs: Array<{ id: NavigationTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'home', label: t('nav.home', 'الرئيسية'), icon: Home },
    { id: 'exams', label: t('nav.exams', 'الامتحانات'), icon: BookOpen },
    { id: 'community', label: t('nav.community', 'المنتدى'), icon: MessageSquare },
    { id: 'challenges', label: language === 'en' ? 'Duels' : 'التحديات', icon: Swords },
    { id: 'profile', label: language === 'en' ? 'Profile' : 'ملفي', icon: User },
  ];

  return (
    <nav
      id="bottom-mobile-nav"
      aria-label="التنقل الرئيسي"
      className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white dark:bg-[#090d16] border-t border-slate-200 dark:border-slate-800 shadow-lg pb-[env(safe-area-inset-bottom,0px)]"
    >
      <div className="grid grid-cols-5 max-w-lg mx-auto h-16 px-1">
        {tabs.map((item) => {
          const Icon = item.icon;
          const isActive = currentTab === item.id;
          return (
            <button
              key={item.id}
              id={`nav-tab-${item.id}`}
              onClick={() => onTabChange(item.id)}
              className={`flex flex-col items-center justify-center gap-1 transition-all relative select-none cursor-pointer ${
                isActive
                  ? 'text-blue-600 dark:text-blue-400 font-bold'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 font-medium'
              }`}
            >
              {isActive && (
                <span className="absolute top-1 w-6 h-1 bg-blue-600 dark:bg-blue-400 rounded-full" />
              )}
              <Icon className={`w-5 h-5 transition-transform ${isActive ? 'scale-105' : ''}`} />
              <span className="text-[10px] leading-none whitespace-nowrap">{item.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
