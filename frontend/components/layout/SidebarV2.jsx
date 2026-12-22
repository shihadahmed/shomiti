'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useAuthStore } from '@/lib/auth';
import { useLang } from '@/lib/useLang';
import { Icon } from '@/components/ui/common';
import { menuSectionsForRole, navLabel } from '@/lib/navigation';

export function Sidebar({ isOpen, onClose, isCollapsed, pendingApprovals = 0 }) {
  const pathname = usePathname();
  const { user } = useAuthStore();
  const { tr } = useLang();
  const [tooltip, setTooltip] = useState(null);

  const role = user?.role || 'member';
  const menuConfig = useMemo(
    () => menuSectionsForRole(role, user?.permissions || []),
    [role, user],
  );

  const hideTooltip = useCallback(() => setTooltip(null), []);

  useEffect(() => {
    const handleResize = () => {
      if (window.innerWidth >= 1024) {
        onClose();
      }
      hideTooltip();
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [onClose, hideTooltip]);

  useEffect(() => {
    hideTooltip();
  }, [isCollapsed, pathname, hideTooltip]);

  useEffect(() => {
    if (!isOpen) return undefined;

    function handleKeyDown(event) {
      if (event.key === 'Escape') onClose();
    }
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  // ফিক্স: একাধিক মেনু একসাথে অ্যাক্টিভ হওয়া বন্ধ করতে ক্লিন ম্যাচার
  const isActive = (href) => {
    if (!pathname || !href) return false;

    // ১. হুবহু ইউআরএল মিলে গেলে সরাসরি অ্যাক্টিভ
    if (pathname === href) return true;

    // ২. ড্যাশবোর্ড যেন অন্য কোনো পেজের সাব-পাথ হিসেবে অ্যাক্টিভ না হয়
    if (href === '/dashboard') return false;

    // ৩. শুধুমাত্র রিয়েল সাব-রাউটগুলোর জন্য (যেমন: /members/create এ থাকলে /members সিলেক্ট থাকবে)
    // তবে /savings এবং /savings/my দুটো আলাদা মেনু থাকলে যাতে সংঘর্ষ না হয়:
    const allHrefs = menuConfig.flatMap((s) => s.items.map((i) => i.href));
    const hasMoreSpecificMatch = allHrefs.some(
      (otherHref) => otherHref !== href && otherHref.startsWith(href) && (pathname === otherHref || pathname.startsWith(otherHref + '/'))
    );

    if (hasMoreSpecificMatch) {
      return false;
    }

    return pathname.startsWith(href + '/');
  };

  const showTooltip = (event, text) => {
    if (!isCollapsed || typeof window === 'undefined' || !window.matchMedia('(min-width: 1024px)').matches) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const top = Math.min(Math.max(rect.top + rect.height / 2, 24), window.innerHeight - 24);
    setTooltip({ text, top, left: rect.right + 12 });
  };

  const itemBase = 'group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-700/30 focus-visible:ring-offset-1';
  const collapsedItem = 'lg:mx-auto lg:h-11 lg:w-11 lg:justify-center lg:gap-0 lg:px-0 lg:py-0';
  const labelVisibility = isCollapsed ? 'lg:hidden' : '';

  return (
    <>
      {/* Mobile backdrop */}
      {isOpen && (
        <div
          className="fixed inset-x-0 bottom-0 top-16 z-30 bg-brand-950/30 backdrop-blur-sm lg:hidden"
          onClick={onClose}
          aria-hidden="true"
        />
      )}

      <aside
        id="app-sidebar"
        className={`
          fixed bottom-0 left-0 top-16 z-40 flex w-60 flex-col border-r border-brand-200/70 bg-white
          transition-[width,transform] duration-300 ease-in-out
          lg:translate-x-0
          ${isCollapsed ? 'lg:w-[68px]' : 'lg:w-60'}
          ${isOpen ? 'translate-x-0 shadow-2xl lg:shadow-none' : '-translate-x-full lg:translate-x-0'}
        `}
        aria-label="Main navigation"
      >
        <nav
          className="sidebar-scroll flex-1 overflow-y-auto px-3 py-4"
          aria-label="Main menu"
          onScroll={hideTooltip}
        >
          <div className="space-y-5">
            {menuConfig.map((section, sectionIndex) => (
              <div key={section.section}>
                <p className={`px-3 pb-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-brand-400 ${isCollapsed ? 'lg:sr-only' : ''}`}>
                  {navLabel(tr, section.section, section.title)}
                </p>
                {isCollapsed && sectionIndex > 0 && (
                  <div className="mx-3 mb-3 hidden h-px bg-brand-100 lg:block" aria-hidden="true" />
                )}

                <ul className="space-y-1" role="list">
                  {section.items.map((item) => {
                    const active = !item.disabled && isActive(item.href);
                    const badgeCount = item.badge === 'pendingApprovals' ? pendingApprovals : 0;
                    const badgeText = badgeCount > 99 ? '99+' : String(badgeCount);
                    const itemTitle = navLabel(tr, item.label, item.defaultTitle);
                    const tooltipText = `${itemTitle}${badgeCount > 0 ? ` · ${badgeText}` : ''}`;

                    if (item.disabled) {
                      const comingSoon = tr('nav.comingSoon');
                      const disabledTooltip = `${itemTitle} · ${comingSoon}`;
                      return (
                        <li key={item.href}>
                          <span
                            className={`${itemBase} ${isCollapsed ? collapsedItem : ''} cursor-not-allowed text-brand-400`}
                            aria-disabled="true"
                            onMouseEnter={(event) => showTooltip(event, disabledTooltip)}
                            onMouseLeave={hideTooltip}
                          >
                            <span className="flex h-5 w-5 shrink-0 items-center justify-center" aria-hidden="true">
                              <Icon name={item.icon} className="h-5 w-5" />
                            </span>
                            <span className={`min-w-0 flex-1 truncate ${labelVisibility}`}>{itemTitle}</span>
                            <span className={`shrink-0 rounded-full bg-brand-100 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-brand-500 ${labelVisibility}`}>
                              {comingSoon}
                            </span>
                          </span>
                        </li>
                      );
                    }

                    return (
                      <li key={item.href}>
                        <Link
                          href={item.href}
                          className={`
                            ${itemBase}
                            ${isCollapsed ? collapsedItem : ''}
                            ${active
                              ? 'bg-brand-100/70 font-semibold text-brand-800 ring-1 ring-inset ring-brand-200/50'
                              : 'font-medium text-brand-700 hover:bg-brand-50 hover:text-brand-900'
                            }
                          `}
                          onClick={() => {
                            hideTooltip();
                            onClose();
                          }}
                          onMouseEnter={(event) => showTooltip(event, tooltipText)}
                          onMouseLeave={hideTooltip}
                          onFocus={(event) => showTooltip(event, tooltipText)}
                          onBlur={hideTooltip}
                          aria-current={active ? 'page' : undefined}
                          aria-label={isCollapsed ? tooltipText : undefined}
                        >
                          <span
                            className={`flex h-5 w-5 shrink-0 items-center justify-center ${
                              active ? 'text-brand-700' : 'text-brand-500 transition-colors group-hover:text-brand-700'
                            }`}
                            aria-hidden="true"
                          >
                            <Icon name={item.icon} className="h-5 w-5" />
                          </span>

                          <span className={`min-w-0 flex-1 truncate ${labelVisibility}`}>{itemTitle}</span>

                          {badgeCount > 0 && (
                            <>
                              <span
                                className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none ${
                                  active ? 'bg-brand-700 text-white' : 'bg-rose-50 text-rose-700'
                                } ${labelVisibility}`}
                              >
                                {badgeText}
                              </span>
                              {isCollapsed && (
                                <span
                                  className="absolute right-0.5 top-0.5 hidden h-4 min-w-[16px] items-center justify-center rounded-full bg-rose-500 px-1 text-[9px] font-bold leading-none text-white ring-2 ring-white lg:inline-flex"
                                  aria-hidden="true"
                                >
                                  {badgeCount > 9 ? '9+' : badgeCount}
                                </span>
                              )}
                            </>
                          )}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        </nav>
      </aside>

      {tooltip && (
        <div
          role="tooltip"
          className="fade-in pointer-events-none fixed z-[70] -translate-y-1/2 whitespace-nowrap rounded-lg bg-brand-900 px-2.5 py-1.5 text-xs font-medium text-white shadow-lg"
          style={{ top: tooltip.top, left: tooltip.left }}
        >
          <span
            className="absolute left-0 top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rotate-45 rounded-[2px] bg-brand-900"
            aria-hidden="true"
          />
          {tooltip.text}
        </div>
      )}
    </>
  );
}

export default Sidebar;
