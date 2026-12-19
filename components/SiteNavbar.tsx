'use client';

import { HoverBorderGradient } from '@/components/ui/hover-border-gradient';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { signOut, useSession } from 'next-auth/react';
import { useEffect, useRef, useState } from 'react';
import { Menu, X } from 'lucide-react';
import { Brand } from './Brand';

export function SiteNavbar() {
  const pathname = usePathname();
  const { data: session, status } = useSession();
  const [open, setOpen] = useState(false);
  const header = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const loggedIn = status === 'authenticated';
  const inWorkspace = pathname === '/meetings' || pathname.startsWith('/meetings/');
  const links = inWorkspace ? [
    { label: 'Pricing', href: '/pricing' }, { label: 'Help center', href: '/help-center' },
  ] : [
    { label: 'Features', href: '/#features' }, { label: 'Pricing', href: '/pricing' }, { label: 'Compare', href: '/#compare' },
  ];
  const adminHref = session?.user?.role === 'admin' ? '/admin' : '/admin/login';
  useEffect(() => { setOpen(false); }, [pathname]);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { setOpen(false); toggle.current?.focus(); } };
    const outside = (event: PointerEvent) => { if (!header.current?.contains(event.target as Node)) setOpen(false); };
    if (open) { document.addEventListener('keydown', escape); document.addEventListener('pointerdown', outside); }
    return () => { document.removeEventListener('keydown', escape); document.removeEventListener('pointerdown', outside); };
  }, [open]);
  return <header ref={header} className="site-header navigation-frame">
    <nav aria-label="Main navigation" className="site-navigation navigation-surface">
      <Brand />
      <div className="site-navigation-links hidden lg:flex">
        {links.map(link => <Link key={link.href} href={link.href} aria-current={pathname === link.href ? 'page' : undefined} className="navigation-link">{link.label}</Link>)}
      </div>
      <div className="site-navigation-account">
        <div className="hidden items-center gap-1 lg:flex">
          <Link href={adminHref} className="navigation-link">Admin</Link>
          {loggedIn
            ? <button type="button" onClick={() => void signOut({ callbackUrl: '/' })} className="navigation-link">Sign out</button>
            : <Link href="/sign-in" className="navigation-link">Sign in</Link>}
        </div>
        <HoverBorderGradient as={Link} href={loggedIn ? '/meetings' : '/sign-in'} className="site-navigation-cta" aria-current={pathname === '/meetings' && loggedIn ? 'page' : undefined}>
          {loggedIn ? 'My meetings' : 'Get started'}
        </HoverBorderGradient>
        <button ref={toggle} type="button" onClick={() => setOpen(!open)} aria-label={open ? 'Close navigation' : 'Open navigation'} aria-expanded={open} aria-controls="mobile-navigation" className="navigation-link navigation-menu-toggle lg:hidden">{open ? <X size={20} aria-hidden="true" /> : <Menu size={20} aria-hidden="true" />}</button>
      </div>
    </nav>
    {open && <nav id="mobile-navigation" aria-label="Mobile navigation" className="navigation-surface site-mobile-menu lg:hidden">
      {links.map(link => <Link key={link.href} href={link.href} aria-current={pathname === link.href ? 'page' : undefined} onClick={() => setOpen(false)} className="navigation-link">{link.label}</Link>)}
      {!inWorkspace && <Link href="/help-center" onClick={() => setOpen(false)} className="navigation-link">Help center</Link>}
      <Link href={adminHref} onClick={() => setOpen(false)} className="navigation-link">Admin</Link>
      {loggedIn
        ? <button type="button" onClick={() => void signOut({ callbackUrl: '/' })} className="navigation-link">Sign out</button>
        : <Link href="/sign-in" onClick={() => setOpen(false)} className="navigation-link">Sign in</Link>}
    </nav>}
  </header>;
}
