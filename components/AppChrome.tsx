'use client';

import { Suspense } from 'react';
import { usePathname } from 'next/navigation';
import { SiteNavbar } from './SiteNavbar';
import { AppGuideChat } from './AppGuideChat';

export function AppChrome() {
  const pathname = usePathname();
  const isRoomPage = pathname?.startsWith('/room/');
  // The presentation route is a focused document viewer inside the meeting.
  if (pathname === '/present' || isRoomPage) return null;
  return (
    <Suspense fallback={null}>
      <SiteNavbar />
      <AppGuideChat />
    </Suspense>
  );
}
