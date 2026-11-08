import {SupportDetail} from '@/components/product/support';
import '@/components/product/product.css';
export const dynamic='force-dynamic';
export const metadata={title:'معالجة تذكرة الدعم'};
export default async function StaffTicket({params}:{params:Promise<{id:string}>}){const {id}=await params;return <SupportDetail staff id={id}/>;}
