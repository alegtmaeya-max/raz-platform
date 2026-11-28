import { LegalPageView, legalMetadata } from '@/components/legal/legal-page';
export const dynamic = 'force-dynamic';
export const metadata = legalMetadata('contact');
export default function Page() { return <LegalPageView slug="contact" />; }
