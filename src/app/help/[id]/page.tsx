import {SupportDetail} from '@/components/product/support';
import '@/components/product/product.css';
export const dynamic='force-dynamic';
export const metadata={title:'متابعة تذكرة الدعم'};
export default async function HelpTicket({params}:{params:Promise<{id:string}>}){const {id}=await params;return <main id="main" tabIndex={-1} className="container section"><SupportDetail id={id}/></main>;}
