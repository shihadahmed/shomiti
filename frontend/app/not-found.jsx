'use client';

import React, { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Icon } from '@/components/ui/common';
import { useLang } from '@/lib/useLang';

export default function Error({ error, reset }) {
  const router = useRouter();
  const { tr } = useLang();

  useEffect(() => {
    console.error('Application error:', error);
  }, [error]);

  const handleTryAgain = () => {
    if (reset) {
      reset();
    } else {
      router.refresh();
    }
  };

  const handleGoHome = () => {
    router.push('/');
  };

  return (
    <div className="relative min-h-screen w-full overflow-hidden bg-brand-50 px-4 py-12 flex items-center justify-center">
      {/* Custom keyframes scoped cleanly inside this component */}
      <style jsx>{`
        @keyframes fadeUp {
          from {
            opacity: 0;
            transform: translateY(14px);
          }
          to {
            opacity: 1;
            transform: translateY(0);
          }
        }
        @keyframes gentleFloat {
          0%, 100% {
            transform: translateY(0px);
          }
          50% {
            transform: translateY(-7px);
          }
        }
        @keyframes needleWobble {
          0%, 100% {
            transform: rotate(32deg);
          }
          25% {
            transform: rotate(46deg);
          }
          50% {
            transform: rotate(22deg);
          }
          75% {
            transform: rotate(38deg);
          }
        }
        @keyframes slowSpin {
          from {
            transform: rotate(0deg);
          }
          to {
            transform: rotate(360deg);
          }
        }
        @keyframes twinkle {
          0%, 100% {
            opacity: 0.2;
            transform: scale(0.9);
          }
          50% {
            opacity: 0.65;
            transform: scale(1.15);
          }
        }
        @keyframes chainDriftTop {
          0%, 100% {
            transform: translate(154px, 66px) rotate(-42deg);
          }
          50% {
            transform: translate(157px, 62px) rotate(-36deg);
          }
        }
        @keyframes chainDriftBottom {
          0%, 100% {
            transform: translate(65px, 153px) rotate(-42deg);
          }
          50% {
            transform: translate(62px, 156px) rotate(-48deg);
          }
        }
        .anim-fade-up {
          opacity: 0;
          animation: fadeUp 0.55s cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }
        .anim-float {
          animation: gentleFloat 4.8s ease-in-out infinite;
        }
        .anim-needle {
          transform-origin: 110px 112px;
          animation: needleWobble 4.5s ease-in-out infinite;
        }
        .anim-gear {
          transform-box: fill-box;
          transform-origin: center;
          animation: slowSpin 14s linear infinite;
        }
        .anim-twinkle {
          transform-box: fill-box;
          transform-origin: center;
          animation: twinkle 3s ease-in-out infinite;
        }
        .anim-chain-top {
          animation: chainDriftTop 5s ease-in-out infinite;
        }
        .anim-chain-bottom {
          animation: chainDriftBottom 5.2s ease-in-out infinite;
        }
      `}</style>

      {/* Subtle architectural grid fading out at edges */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(0, 0, 0, 0.045) 1px, transparent 1px), linear-gradient(to bottom, rgba(0, 0, 0, 0.045) 1px, transparent 1px)',
          backgroundSize: '46px 46px',
          maskImage: 'radial-gradient(ellipse 68% 68% at 50% 48%, #000 45%, transparent 100%)',
          WebkitMaskImage: 'radial-gradient(ellipse 68% 68% at 50% 48%, #000 45%, transparent 100%)',
        }}
      />

      {/* Soft ambient tint using brand palette */}
      <div className="pointer-events-none absolute -top-24 -left-24 h-80 w-80 rounded-full bg-brand-200/25 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-24 -right-24 h-80 w-80 rounded-full bg-brand-100/40 blur-3xl" />

      <div className="relative z-10 w-full max-w-[600px] flex flex-col items-center text-center">
        {/* Top pill badge */}
        <div
          className="anim-fade-up mb-6 inline-flex items-center gap-2 rounded-full border border-brand-200 bg-brand-100/80 px-4 py-1.5 text-xs font-semibold uppercase tracking-[0.07em] text-brand-800 shadow-xs"
          style={{ animationDelay: '0.05s' }}
        >
          <span className="h-1.5 w-1.5 rounded-full bg-brand-600 animate-pulse" />
          <span>ERROR OCCURRED</span>
          <span className="text-brand-400">•</span>
          <span>500</span>
        </div>

        {/* Animated Compass + Broken Chain + Gear illustration */}
        <div
          className="anim-fade-up mb-6 w-[220px] h-[220px] sm:w-[240px] sm:h-[240px] text-brand-600"
          style={{ animationDelay: '0.12s' }}
        >
          <div className="anim-float h-full w-full">
            <svg
              viewBox="0 0 220 220"
              className="w-full h-full"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
              aria-hidden="true"
            >
              {/* Subtle sparkle accents */}
              <path
                className="anim-twinkle"
                d="M52 80L54 85L59 87L54 89L52 94L50 89L45 87L50 85L52 80Z"
                fill="currentColor"
                opacity="0.35"
              />
              <circle
                className="anim-twinkle"
                style={{ animationDelay: '0.7s' }}
                cx="164"
                cy="95"
                r="3"
                fill="currentColor"
                opacity="0.4"
              />
              <circle
                className="anim-twinkle"
                style={{ animationDelay: '1.2s' }}
                cx="166"
                cy="128"
                r="2"
                fill="currentColor"
                opacity="0.25"
              />
              <circle
                className="anim-twinkle"
                style={{ animationDelay: '0.4s' }}
                cx="58"
                cy="134"
                r="2.5"
                fill="currentColor"
                opacity="0.3"
              />
              <circle
                className="anim-twinkle"
                style={{ animationDelay: '1.5s' }}
                cx="122"
                cy="52"
                r="2"
                fill="currentColor"
                opacity="0.35"
              />

              {/* Top compass hanging ring */}
              <circle cx="110" cy="56" r="12" fill="currentColor" opacity="0.15" stroke="currentColor" strokeWidth="2.5" />
              <circle cx="110" cy="56" r="6" fill="#ffffff" stroke="currentColor" strokeWidth="2" />
              <rect x="103" y="65" width="14" height="10" rx="2" fill="currentColor" opacity="0.7" stroke="currentColor" strokeWidth="2" />

              {/* Top-right broken chain link (gentle drift) */}
              <g className="anim-chain-top">
                <rect x="-18" y="-10" width="36" height="20" rx="10" fill="currentColor" opacity="0.18" stroke="currentColor" strokeWidth="2.5" />
                <rect x="-10" y="-4" width="20" height="8" rx="4" fill="#ffffff" stroke="currentColor" strokeWidth="2" />
              </g>

              {/* Bottom-left chain link (gentle drift) */}
              <g className="anim-chain-bottom">
                <rect x="-18" y="-10" width="36" height="20" rx="10" fill="currentColor" opacity="0.3" stroke="currentColor" strokeWidth="2.5" />
                <rect x="-10" y="-4" width="20" height="8" rx="4" fill="#ffffff" stroke="currentColor" strokeWidth="2" />
              </g>

              {/* Bottom-right gear (slow continuous spin) */}
              <g transform="translate(148 150)">
                <g className="anim-gear">
                  <path
                    d="M0 -22 L5 -22 L7 -16 L12 -14 L17 -17 L20 -13 L17 -8 L19 -3 L24 -1 L24 4 L19 6 L17 11 L20 16 L16 20 L11 17 L6 19 L4 24 L-1 24 L-3 19 L-8 17 L-13 20 L-17 16 L-14 11 L-16 6 L-21 4 L-21 -1 L-16 -3 L-14 -8 L-17 -13 L-13 -17 L-8 -14 L-3 -16 L-1 -22 Z"
                    fill="currentColor"
                    opacity="0.2"
                    stroke="currentColor"
                    strokeWidth="2.3"
                    strokeLinejoin="round"
                  />
                  <circle cx="1.5" cy="1" r="8" fill="#ffffff" stroke="currentColor" strokeWidth="2.2" />
                </g>
              </g>

              {/* Main compass outer body */}
              <circle cx="110" cy="112" r="42" fill="currentColor" opacity="0.88" stroke="#1f2937" strokeWidth="2.5" />
              <circle cx="110" cy="112" r="35" fill="#ffffff" opacity="0.18" />
              <circle cx="110" cy="112" r="31" fill="#ffffff" stroke="#1f2937" strokeWidth="2.2" />

              {/* Compass tick marks */}
              <line x1="110" y1="86" x2="110" y2="91" stroke="#374151" strokeWidth="2.2" strokeLinecap="round" />
              <line x1="110" y1="133" x2="110" y2="138" stroke="#374151" strokeWidth="2.2" strokeLinecap="round" />
              <line x1="84" y1="112" x2="89" y2="112" stroke="#374151" strokeWidth="2.2" strokeLinecap="round" />
              <line x1="131" y1="112" x2="136" y2="112" stroke="#374151" strokeWidth="2.2" strokeLinecap="round" />

              {/* Compass diagonal needle (wobbles naturally) */}
              <g className="anim-needle">
                <g transform="translate(110 112)">
                  <path d="M0 -25 L8 0 L0 4 L-8 0 Z" fill="currentColor" opacity="0.35" stroke="#1f2937" strokeWidth="2" strokeLinejoin="round" />
                  <path d="M0 25 L8 0 L0 4 L-8 0 Z" fill="currentColor" stroke="#1f2937" strokeWidth="2" strokeLinejoin="round" />
                  <circle cx="0" cy="0" r="3.5" fill="#ffffff" stroke="#1f2937" strokeWidth="2" />
                </g>
              </g>
            </svg>
          </div>
        </div>

        {/* Title */}
        <h1
          className="anim-fade-up mb-3 text-3xl sm:text-[38px] font-bold tracking-tight text-brand-900 leading-tight"
          style={{ animationDelay: '0.2s' }}
        >
          {tr('error.title', 'Something went wrong')}
        </h1>

        {/* Subtitle */}
        <p
          className="anim-fade-up mb-8 max-w-[440px] text-sm sm:text-[15px] leading-relaxed text-brand-600"
          style={{ animationDelay: '0.28s' }}
        >
          {tr(
            'error.description',
            'An unexpected error occurred while processing your request. Please try again or return to the dashboard.'
          )}
        </p>

        {/* Action buttons using brand palette */}
        <div
          className="anim-fade-up flex flex-wrap items-center justify-center gap-3.5"
          style={{ animationDelay: '0.36s' }}
        >
          <button
            type="button"
            onClick={handleTryAgain}
            className="group inline-flex items-center gap-2 rounded-lg bg-brand-600 px-5 py-2.5 text-sm font-medium text-white shadow-xs transition duration-200 hover:bg-brand-700 active:scale-[0.98] cursor-pointer"
          >
            <Icon name="refresh" className="h-4 w-4 transition-transform duration-300 group-hover:rotate-180" />
            <span>{tr('error.tryAgain', 'Try again')}</span>
          </button>

          <button
            type="button"
            onClick={handleGoHome}
            className="group inline-flex items-center gap-2 rounded-lg border border-brand-200 bg-white px-5 py-2.5 text-sm font-medium text-brand-900 shadow-xs transition duration-200 hover:bg-brand-50 active:scale-[0.98] cursor-pointer"
          >
            <Icon name="arrowLeft" className="h-4 w-4 transition-transform duration-200 group-hover:-translate-x-1" />
            <span>{tr('error.goHome', 'Go back home')}</span>
          </button>
        </div>

        {/* Technical details accordion (only in development) */}
        {process.env.NODE_ENV === 'development' && error && (
          <details
            className="anim-fade-up mt-9 w-full max-w-[480px] overflow-hidden rounded-lg border border-brand-200 bg-white text-left shadow-xs"
            style={{ animationDelay: '0.44s' }}
          >
            <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-[13px] font-semibold text-brand-900 hover:bg-brand-50">
              <span className="text-[10px] text-brand-500">▸</span>
              <span>Show technical details</span>
            </summary>
            <pre className="max-h-56 overflow-auto border-t border-brand-100 bg-brand-900 p-4 text-[11px] leading-relaxed text-brand-50">
              {error.message || String(error)}
              {error.stack && `\n\n${error.stack}`}
            </pre>
          </details>
        )}
      </div>
    </div>
  );
}