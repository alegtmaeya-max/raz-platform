import {SupportList} from '@/components/product/support';
import '@/components/product/product.css';
export const dynamic='force-dynamic';
export const metadata={title:'تذاكر الدعم'};
export default async function Help({searchParams}:{searchParams:Promise<{before?:string}>}){const {before}=await searchParams;return <main id="main" tabIndex={-1} className="container section"><SupportList before={before}/></main>;}
