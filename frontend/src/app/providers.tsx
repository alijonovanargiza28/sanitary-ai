'use client';
import { AppRouterCacheProvider } from '@mui/material-nextjs/v15-appRouter';
import { LocaleProvider } from '../components/locale-provider';
import { AppShell } from '../components/app-shell';
export default function Providers({ children }: { children: React.ReactNode }) { return <AppRouterCacheProvider><LocaleProvider><AppShell>{children}</AppShell></LocaleProvider></AppRouterCacheProvider>; }
