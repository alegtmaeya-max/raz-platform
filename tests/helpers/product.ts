import type { PGlite } from '@electric-sql/pglite';
import { asUser, createDatabase, createUser, userId } from './database';
export async function productRpc<T = any>(db: PGlite, call: string, args: unknown[] = []): Promise<T> {
  return (await db.query<{ value: T }>(`select public.${call} as value`, args)).rows[0].value;
}
export async function productFixture() {
  const db = await createDatabase();
  for (let n=1;n<=5;n++) await createUser(db,n,{mfa:n<=3});
  await db.query('select private.bootstrap_first_admin($1,$2)',[userId(1),'Isolated product fixture']);
  await asUser(db,1,{aal:'aal2'});
  await productRpc(db,'admin_set_role($1,$2,true,$3)',[userId(2),'training_admin','Isolated training admin']);
  await productRpc(db,'admin_set_role($1,$2,true,$3)',[userId(3),'trainer','Isolated assigned trainer']);
  await asUser(db,2,{aal:'aal2'});
  const save = (entity:string,payload:object) => productRpc(db,'training_save($1,$2,0)',[entity,JSON.stringify(payload)]);
  const category=await save('category',{name:'Test category',slug:'product-test',description:'',active:true});
  const trainer=await save('trainer',{display_name:'Test trainer',bio:'',specialty:'',user_id:userId(3),active:true});
  let course=await save('course',{slug:'product-course',title:'Product course',summary:'Isolated product course for tests.',outcomes:['Learn'],audience:'Learners',prerequisites:'',category_id:category.id});
  course=await productRpc(db,'training_transition($1,$2,$3,$4)',['course',course.id,course.version,'published']);
  let offering=await save('offering',{course_id:course.id,starts_at:'2099-01-10T09:00:00Z',ends_at:'2099-01-10T13:00:00Z',registration_opens_at:'2020-01-01T00:00:00Z',registration_closes_at:'2099-01-09T23:00:00Z',delivery_mode:'online',location:'',price_halalas:0,capacity:1,attendance_threshold_bps:8000,completion_requirements:'Attend the required sessions.'});
  const session=await save('session',{offering_id:offering.id,title:'Test session',starts_at:'2099-01-10T09:00:00Z',ends_at:'2099-01-10T11:00:00Z',active:true});
  let workspace=await productRpc(db,'training_workspace()');
  offering=workspace.offerings[0];
  offering=await productRpc(db,'training_assign_trainer($1,$2,true,$3)',[offering.id,trainer.id,offering.version]);
  offering=await productRpc(db,'training_transition($1,$2,$3,$4)',['offering',offering.id,offering.version,'published']);
  const settings=await productRpc(db,'registration_configure($1,$2,true,1,$3)',['Fixture registration policy','These are isolated test terms, not a real center policy.','Approve fixture policy']);
  await asUser(db,4);
  const context=await productRpc(db,'registration_context($1)',[offering.id]);
  const enroll=()=>productRpc<string>(db,'registration_enroll_free($1,$2,$3,$4,true)',[offering.id,context.terms_id,context.policy.id,'Test learner']);
  return {db,course,offering,session,trainer,settings,context,enroll};
}
