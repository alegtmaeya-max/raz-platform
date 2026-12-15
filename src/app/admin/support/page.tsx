import {SupportList} from '@/components/product/support';
import '@/components/product/product.css';
export const dynamic='force-dynamic';
export const metadata={title:'رسائل المتدربين'};
export default async function StaffSupport({searchParams}:{searchParams:Promise<{before?:string}>}){const {before}=await searchParams;return <SupportList staff before={before}/>;}
