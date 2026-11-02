import {AssignmentPage} from '@/components/product/assignment-page';
import '@/components/product/product.css';
export const dynamic='force-dynamic';
export const metadata={title:'الواجب وتسليماتي'};
export default async function LearnerAssignment({params}:{params:Promise<{id:string;assignment:string}>}){const {id,assignment}=await params;return <main id="main" tabIndex={-1} className="container section"><AssignmentPage offering={id} assignment={assignment} portal="learner"/></main>;}
