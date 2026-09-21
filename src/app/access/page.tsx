import { PhoneLogin } from '@/components/phone-login';
import { phoneAuthReady } from '@/lib/config';
export const metadata = { title: 'دخول الدورة' };
export const dynamic = 'force-dynamic';
export default function Access() {
  return <main id="main" tabIndex={-1} className="container section"><div className="access-shell"><div className="page-heading"><span className="eyebrow">أهلًا بعودتك</span><h1>الوصول إلى دورتك</h1><p>استخدم رقم الجوال المسجل في الدورة. لا تحتاج إلى كلمة مرور.</p></div><section className="panel"><PhoneLogin enabled={phoneAuthReady()} /></section></div></main>;
}
