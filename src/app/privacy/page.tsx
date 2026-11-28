import { LegalDocumentView, legalDocumentMetadata } from '@/components/legal/legal-page';
export const dynamic = 'force-dynamic';
export const generateMetadata = () => legalDocumentMetadata('privacy');
export default function Page() { return <LegalDocumentView kind="privacy" />; }
