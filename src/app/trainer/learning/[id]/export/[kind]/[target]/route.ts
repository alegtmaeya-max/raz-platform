import {exportResults} from '@/lib/product/export-route';
export const dynamic='force-dynamic';
export async function GET(_request:Request,{params}:{params:Promise<{id:string;kind:string;target:string}>}){const {id,kind,target}=await params;return exportResults('trainer',id,kind,target);}
