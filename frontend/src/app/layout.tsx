import type { Metadata } from 'next';
import Providers from './providers';
export const metadata: Metadata = { title: 'Sanitari AI', description: 'Kimchi factory safety monitoring foundation' };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) { return <html lang="en"><body><Providers>{children}</Providers></body></html>; }
