import {AssignmentPage} from '@/components/product/assignment-page';
import '@/components/product/product.css';
export const dynamic='force-dynamic';
export const metadata={title:'مراجعة واجبات دفعتي'};
export default async function TrainerAssignment({params,searchParams}:{params:Promise<{id:string;assignment:string}>;searchParams:Promise<{before?:string;submission?:string;sort?:string;status?:string}>}){const [{id,assignment},query]=await Promise.all([params,searchParams]);return <AssignmentPage offering={id} assignment={assignment} portal="trainer" before={query.before} submission={query.submission} sort={query.sort} status={query.status}/>;}
