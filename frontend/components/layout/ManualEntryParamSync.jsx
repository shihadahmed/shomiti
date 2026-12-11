'use client';

import { Suspense, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';

function Reader({ onOpen }) {
  const router = useRouter();
  const searchParams = useSearchParams();

  useEffect(() => {
    if (searchParams.get('manual') !== '1') return;
    const memberId = searchParams.get('memberId');
    if (!memberId) return;
    onOpen({
      memberId,
      memberName: searchParams.get('memberName') || '',
      period: searchParams.get('period') || '',
    });
    router.replace('/savings');
  }, [searchParams, onOpen, router]);

  return null;
}

export default function ManualEntryParamSync({ onOpen }) {
  return (
    <Suspense fallback={null}>
      <Reader onOpen={onOpen} />
    </Suspense>
  );
}
