import {AssignmentPage} from '@/components/product/assignment-page';
import '@/components/product/product.css';
export const dynamic='force-dynamic';
export const metadata={title:'مراجعة الواجب'};
export default async function AdminAssignment({params,searchParams}:{params:Promise<{id:string;assignment:string}>;searchParams:Promise<{before?:string;submission?:string}>}){const [{id,assignment},query]=await Promise.all([params,searchParams]);return <AssignmentPage offering={id} assignment={assignment} portal="admin" before={query.before} submission={query.submission}/>;}
