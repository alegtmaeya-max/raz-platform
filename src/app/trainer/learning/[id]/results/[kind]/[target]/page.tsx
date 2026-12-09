import {ResultsPage} from '@/components/product/results-page';
export const dynamic='force-dynamic';
export const metadata={title:'نتائج المتدربين'};
export default async function Results({params,searchParams}:{params:Promise<{id:string;kind:string;target:string}>;searchParams:Promise<{sort?:string;status?:string}>}){const [{id,kind,target},query]=await Promise.all([params,searchParams]);return <ResultsPage offering={id} kind={kind} target={target} portal="trainer" sort={query.sort} status={query.status}/>;}
