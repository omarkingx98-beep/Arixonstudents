import React from 'react';
import { Logo } from './Logo';
import { useTheme } from '../context/ThemeContext';
import { useAuth } from '../context/AuthContext';
import { useAdmin } from '../context/AdminContext';
import { useLanguage } from '../context/LanguageContext';
import {
  Sun,
  Moon,
  Settings,
  Home,
  BookOpen,
  Trophy,
  User,
  ShieldCheck,
  Bell,
  Menu,
  MessageSquare,
  Swords,
  Calendar,
} from 'lucide-react';
import type { NavigationTab } from '../types';

interface HeaderProps {
  currentTab: NavigationTab;
  onTabChange: (tab: NavigationTab) => void;
  onOpenSettings: () => void;
  onOpenTutorial?: () => void;
  onOpenAdmin?: () => void;
  onOpenNotifications?: () => void;
  onOpenUserSearch?: () => void;
  onOpenSideMenu?: () => void;
  unreadNotificationsCount?: number;
}

export const Header: React.FC<HeaderProps> = ({
  currentTab,
  onTabChange,
  onOpenSettings,
  onOpenAdmin,
  onOpenNotifications,
  onOpenSideMenu,
  unreadNotificationsCount = 0,
}) => {
  const { theme, toggleTheme } = useTheme();
  const { profile } = useAuth();
  const { isAdmin } = useAdmin();
  const { t, language } = useLanguage();

  const navItems: Array<{ id: NavigationTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'home', label: t('nav.home', 'الرئيسية'), icon: Home },
    { id: 'exams', label: t('nav.exams', 'الامتحانات'), icon: BookOpen },
    { id: 'community', label: t('nav.community', 'المنتدى'), icon: MessageSquare },
    { id: 'challenges', label: language === 'en' ? 'Challenges' : 'التحديات', icon: Swords },
    { id: 'study-plan', label: t('nav.study_plan', 'خطة الدراسة'), icon: Calendar },
    { id: 'leaderboard', label: language === 'en' ? 'Ranks' : 'الترتيب', icon: Trophy },
    { id: 'profile', label: language === 'en' ? 'Profile' : 'ملفي', icon: User },
  ];

  const hasUnread = unreadNotificationsCount > 0;

  return (
    <header className="sticky top-0 z-30 w-full bg-white dark:bg-[#090d16] border-b border-slate-200 dark:border-slate-800 transition-colors shadow-xs">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 h-16 flex items-center justify-between gap-3">
        {/* Menu Trigger & Brand Logo */}
        <div className="flex items-center gap-2.5 shrink-0">
          {onOpenSideMenu && (
            <button
              id="side-menu-trigger-btn"
              onClick={onOpenSideMenu}
              aria-label="القائمة الرئيسية"
              className="p-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors cursor-pointer shrink-0"
              title="القائمة"
            >
              <Menu className="w-5 h-5" />
            </button>
          )}

          <div onClick={() => onTabChange('home')} className="cursor-pointer shrink-0">
            <Logo size="md" />
          </div>
        </div>

        {/* Desktop Navigation Links */}
        <nav className="hidden lg:flex items-center gap-1 overflow-x-auto scrollbar-none">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = currentTab === item.id;
            return (
              <button
                key={item.id}
                id={`desktop-nav-tab-${item.id}`}
                onClick={() => onTabChange(item.id)}
                className={`flex items-center gap-1.5 px-2.5 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Right Action Icons */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {isAdmin && onOpenAdmin && (
            <button
              id="admin-portal-header-btn"
              onClick={onOpenAdmin}
              aria-label="لوحة الإدارة"
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-600 dark:text-amber-400 hover:bg-amber-500/20 text-xs font-bold transition-all cursor-pointer shrink-0 whitespace-nowrap"
              title="لوحة تحكم المشرف العام"
            >
              <ShieldCheck className="w-4 h-4 text-amber-500 shrink-0" />
              <span className="text-xs hidden sm:inline">الإدارة</span>
            </button>
          )}

          <button
            id="theme-toggle-header-btn"
            onClick={toggleTheme}
            aria-label="تبديل المظهر"
            className="p-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700/80 transition-colors cursor-pointer shrink-0"
            title="تبديل المظهر"
          >
            {theme === 'dark' ? (
              <Sun className="w-4 h-4 text-amber-400" />
            ) : (
              <Moon className="w-4 h-4 text-slate-700" />
            )}
          </button>

          {onOpenNotifications && (
            <button
              id="notifications-header-btn"
              onClick={onOpenNotifications}
              aria-label="الإشعارات والرسائل"
              className={`p-2 rounded-xl border transition-all cursor-pointer shrink-0 relative ${
                hasUnread
                  ? 'border-red-400 dark:border-red-600 bg-red-600 text-white shadow-sm hover:bg-red-700'
                  : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700/80'
              }`}
              title={hasUnread ? `لديك ${unreadNotificationsCount} إشعار/رسالة جديدة` : 'الإشعارات والتنبيهات'}
            >
              <Bell className="w-4 h-4" />
              {hasUnread && (
                <span className="absolute -top-1 -right-1 px-1.5 py-0.2 rounded-full text-[10px] font-black bg-red-900 text-white ring-2 ring-white dark:ring-[#090d16] tabular-nums">
                  {unreadNotificationsCount > 9 ? '+9' : unreadNotificationsCount}
                </span>
              )}
            </button>
          )}

          <button
            id="settings-header-btn"
            onClick={onOpenSettings}
            aria-label={t('nav.settings', 'الإعدادات')}
            className="p-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700/80 transition-colors cursor-pointer shrink-0"
            title={t('nav.settings', 'الإعدادات')}
          >
            <Settings className="w-4 h-4" />
          </button>

          {profile && (
            <button
              id="header-user-avatar-btn"
              onClick={() => onTabChange('profile')}
              className="flex items-center gap-1.5 pl-1.5 pr-1 py-1 rounded-full border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800 hover:border-blue-300 dark:hover:border-blue-700 transition-all cursor-pointer shrink-0"
              title={t('nav.profile', 'الملف الشخصي')}
            >
              <img
                src={profile.photoURL || '/favicon-192x192.png'}
                alt={profile.username}
                className="w-7 h-7 rounded-full object-cover"
              />
              <span className="hidden xl:inline text-xs font-bold text-slate-800 dark:text-slate-200 max-w-[90px] truncate">
                {profile.username}
              </span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
};
