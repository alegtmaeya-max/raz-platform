import Link from 'next/link';
import { signOut } from '@/lib/access/actions';
import type { ExitPortal } from '@/lib/access/types';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'الوصول غير متاح' };
export default async function AccessDenied({ searchParams }: { searchParams: Promise<{ reason?: string; portal?: string }> }) {
  const params = await searchParams;
  const disabled = params.reason === 'disabled';
  const portal: ExitPortal | undefined = params.portal === 'staff' || params.portal === 'learner' ? params.portal : undefined;
  return <main id="main" tabIndex={-1} className="container section"><section className="empty access-shell">
    <span className="eyebrow">صلاحية الوصول</span><h1>{disabled ? 'الحساب موقوف' : 'هذه المساحة غير متاحة لحسابك'}</h1>
    <p>{disabled ? 'يرجى التواصل مع مسؤول المركز لمراجعة حالة الحساب.' : 'راجع مسؤول المركز إذا كانت مهامك تتطلب الوصول إلى هذه المساحة.'}</p>
    <div className="actions"><Link className="button secondary" href="/">العودة للرئيسية</Link><form action={signOut}>{portal && <input type="hidden" name="portal" value={portal} />}<button className="button">الدخول بحساب آخر</button></form></div>
  </section></main>;
}
