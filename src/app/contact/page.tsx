import { ContactPageView, contactMetadata } from '@/components/legal/legal-page';
export const dynamic = 'force-dynamic';
export const generateMetadata = () => contactMetadata();
export default function Page() { return <ContactPageView />; }
