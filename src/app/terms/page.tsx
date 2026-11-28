import { LegalPageView, legalMetadata } from '@/components/legal/legal-page';
export const dynamic = 'force-dynamic';
export const metadata = legalMetadata('terms');
export default function Page() { return <LegalPageView slug="terms" />; }
