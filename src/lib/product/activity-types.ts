export type ActivityPortal='learner'|'admin'|'trainer';
export type Assignment={id:string;offering_id:string;title:string;instructions:string;available_from:string;due_at:string;is_open:boolean;max_submissions:number;max_score:number;pass_score:number;version?:number;edited_at?:string|null;instructions_edited_at?:string|null};
export type AssignmentReview={version:number;decision:'graded'|'revise';score:number|null;comment:string;reason?:string;created_at:string};
export type Submission={id:string;attempt_number:number;body:string;submitted_at:string;reviews:AssignmentReview[];full_name?:string;is_latest?:boolean;history?:{id:string;attempt_number:number;submitted_at:string}[]};
export type AssignmentDetail={assignment:Assignment;can_edit:boolean;can_submit:boolean;draft:{body:string;version:number;updated_at:string}|null;submissions:Submission[]};
export type SubmissionSummary={id:string;full_name:string;attempt_number:number;submitted_at:string;review:{version:number;decision:'graded'|'revise';score:number|null}|null};
export type FeedbackForm={id:string;title:string;question:string;available_from:string;available_until:string;is_open:boolean;version?:number;edited_at?:string|null;instructions_edited_at?:string|null;own_rating:number|null;summary:{responses:number;average:number|null;distribution:number[]}|null};
export type ActivityWorkspace={can_edit:boolean;assignments:Assignment[];feedback:FeedbackForm[]};
export function activityRoot(offering:string,portal:ActivityPortal){return portal==='learner'?`/my-courses/${offering}`:portal==='admin'?`/admin/operations/${offering}`:`/trainer/learning/${offering}`;}
