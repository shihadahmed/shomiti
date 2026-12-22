'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useLang } from '@/lib/useLang';
import { apiClient } from '@/lib/api';
import { Icon, Avatar } from '@/components/ui/common';
import GlobalSearch from './GlobalSearch';

export default function AppHeader({
  user,
  unreadNotifications = 0,
  sidebarCollapsed,
  onToggleSidebar,
  mobileOpen,
  onToggleMobile,
  onOpenPassword,
  onLogout,
}) {
  const pathname = usePathname();
  const { tr, lang, setLang } = useLang();
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const menuRef = useRef(null);

  const displayName = lang === 'bn' && user?.nameBn ? user.nameBn : user?.name;
  const roleLabel = user?.role ? tr(`role.${user.role}`) : tr('role.0');

  useEffect(() => {
    setUserMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!userMenuOpen) return undefined;

    function handlePointerDown(event) {
      if (menuRef.current && !menuRef.current.contains(event.target)) {
        setUserMenuOpen(false);
      }
    }
    function handleKeyDown(event) {
      if (event.key === 'Escape') setUserMenuOpen(false);
    }

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [userMenuOpen]);

  const changeLanguage = async (nextLang) => {
    if (nextLang === lang) return;
    setLang(nextLang);
    try {
      await apiClient.post('/auth/update-language', { language: nextLang });
    } catch (error) {
      console.error('Failed to save language preference:', error);
    }
  };

  return (
    <header className="sticky top-0 z-50 h-16 w-full border-b border-brand-200/70 bg-white/95 backdrop-blur-md">
      <div className="flex h-full w-full items-center gap-2 px-2.5 sm:gap-3 sm:px-4 lg:px-6">
        {/* Left: sidebar toggle + brand */}
        <div className="flex min-w-0 items-center gap-1.5 sm:gap-2.5">
          <button
            type="button"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-brand-700 transition-colors hover:bg-brand-50 hover:text-brand-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-700/30 lg:hidden"
            onClick={onToggleMobile}
            aria-label={mobileOpen ? tr('shell.close') : tr('shell.menu')}
            aria-expanded={mobileOpen}
            aria-controls="app-sidebar"
          >
            <Icon name={mobileOpen ? 'close' : 'menu'} className="h-5 w-5" />
          </button>

          <button
            type="button"
            className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-brand-200/70 bg-brand-50/60 text-brand-700 transition-colors hover:border-brand-200 hover:bg-brand-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-700/30 lg:inline-flex"
            onClick={onToggleSidebar}
            aria-label={sidebarCollapsed ? tr('sidebar.expand') : tr('sidebar.collapse')}
            aria-expanded={!sidebarCollapsed}
            aria-controls="app-sidebar"
            title={sidebarCollapsed ? tr('sidebar.expand') : tr('sidebar.collapse')}
          >
            <Icon name={sidebarCollapsed ? 'chevronsRight' : 'chevronsLeft'} className="h-4 w-4" />
          </button>

          <Link
            href="/dashboard"
            className="flex min-w-0 items-center gap-2 rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-700/30 sm:gap-2.5"
            aria-label={tr('app.name')}
          >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-brand-700 shadow-sm ring-1 ring-brand-200/80 sm:h-9 sm:w-9">
              <img src="/logo.png" alt="" className="h-full w-full object-cover" aria-hidden="true" />
            </span>
            <span className="max-w-[84px] text-[11px] font-semibold leading-[1.15] text-brand-950 min-[380px]:max-w-[112px] sm:max-w-none sm:whitespace-nowrap sm:text-[15px] sm:leading-tight">
              {tr('app.name')}
            </span>
          </Link>
        </div>

        {/* Right: search, notifications, profile */}
        <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-2">
          <GlobalSearch className="w-40 lg:w-56 xl:w-64" />

          <Link
            href="/notifications"
            className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-brand-700 transition-colors hover:bg-brand-50 hover:text-brand-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-700/30"
            aria-label={`${tr('settings.notifications')}${unreadNotifications > 0 ? ` (${unreadNotifications})` : ''}`}
          >
            <Icon name="bell" className="h-5 w-5" />
            {unreadNotifications > 0 && (
              <span className="absolute right-0.5 top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-bold leading-none text-white shadow-sm ring-2 ring-white">
                {unreadNotifications > 99 ? '99+' : unreadNotifications}
              </span>
            )}
          </Link>

          <span className="mx-0.5 hidden h-6 w-px bg-brand-200/70 sm:block" aria-hidden="true" />

          <div className="relative" ref={menuRef}>
            <button
              type="button"
              className="flex items-center gap-1.5 rounded-xl p-1 text-left transition-colors hover:bg-brand-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-700/30 sm:gap-2.5 sm:px-2 sm:py-1.5"
              onClick={() => setUserMenuOpen((open) => !open)}
              aria-haspopup="menu"
              aria-expanded={userMenuOpen}
              aria-label={`${displayName || 'Profile'}${roleLabel ? `, ${roleLabel}` : ''}`}
            >
              <span className="hidden min-w-0 flex-col items-end leading-tight md:flex">
                <span className="max-w-[7.5rem] truncate text-sm font-semibold text-brand-950 lg:max-w-[10rem]">{displayName}</span>
                <span className="max-w-[7.5rem] truncate text-[11px] font-medium text-brand-500 lg:max-w-[10rem]">{roleLabel}</span>
              </span>
              <Avatar name={displayName} src={user?.photo} size="md" className="ring-2 ring-brand-100" />
              <Icon
                name="chevronDown"
                className={`hidden h-4 w-4 shrink-0 text-brand-400 transition-transform duration-200 sm:block ${userMenuOpen ? 'rotate-180' : ''}`}
              />
            </button>

            {userMenuOpen && (
              <div
                className="fade-in absolute right-0 top-full z-50 mt-2 w-72 max-w-[calc(100vw-1.5rem)] origin-top-right overflow-hidden rounded-2xl border border-brand-200/80 bg-white p-2 shadow-xl"
                role="menu"
              >
                {/* User identity */}
                <div className="mb-2 flex items-center gap-3 rounded-xl border border-brand-100 bg-brand-50/70 p-3">
                  <Avatar name={displayName} src={user?.photo} size="md" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-brand-950">{displayName}</p>
                    <span className="mt-0.5 inline-block rounded-md bg-brand-100 px-1.5 py-0.5 text-[10px] font-semibold text-brand-700">
                      {roleLabel}
                    </span>
                    <p className="mt-1 truncate text-[11px] text-brand-500">{user.email || user.phone}</p>
                  </div>
                </div>

                {/* Language switcher */}
                <div className="mb-2 rounded-xl border border-brand-100 bg-brand-50/50 p-2">
                  <div className="flex items-center justify-between px-1 pb-1.5">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-brand-500">
                      {tr('shell.language')}
                    </span>
                    <span className="text-[10px] font-semibold text-brand-500">
                      {lang === 'bn' ? 'বাংলা ভার্সন' : 'English Mode'}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => changeLanguage('bn')}
                      className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition-colors ${
                        lang === 'bn'
                          ? 'bg-brand-700 text-white shadow-sm'
                          : 'text-brand-700 hover:bg-white hover:text-brand-900'
                      }`}
                    >
                      <span>বাংলা</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => changeLanguage('en')}
                      className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition-colors ${
                        lang === 'en'
                          ? 'bg-brand-700 text-white shadow-sm'
                          : 'text-brand-700 hover:bg-white hover:text-brand-900'
                      }`}
                    >
                      <span>English</span>
                    </button>
                  </div>
                </div>

                {/* Menu links */}
                <div className="space-y-0.5 py-1">
                  <Link
                    href="/settings"
                    className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium text-brand-800 transition-colors hover:bg-brand-50 hover:text-brand-950"
                    role="menuitem"
                    onClick={() => setUserMenuOpen(false)}
                  >
                    <Icon name="settings" className="h-4 w-4 text-brand-600" />
                    {tr('shell.myAccount')}
                  </Link>

                  <button
                    type="button"
                    className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium text-brand-800 transition-colors hover:bg-brand-50 hover:text-brand-950"
                    onClick={() => {
                      setUserMenuOpen(false);
                      onOpenPassword();
                    }}
                    role="menuitem"
                  >
                    <Icon name="lock" className="h-4 w-4 text-brand-600" />
                    {tr('shell.changePassword')}
                  </button>
                </div>

                {/* Sign out */}
                <div className="mt-1 border-t border-brand-100 pt-1">
                  <button
                    type="button"
                    className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium text-rose-600 transition-colors hover:bg-rose-50"
                    onClick={() => {
                      setUserMenuOpen(false);
                      onLogout();
                    }}
                    role="menuitem"
                  >
                    <Icon name="logout" className="h-4 w-4" />
                    {tr('shell.logout')}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
