import {requireStaff} from '@/lib/access/server';
import {formatMakkahDate} from '@/lib/catalog-data';
type Row={id:string;full_name:string;status:string;created_at:string};
const statuses:Record<string,string>={pending:'بانتظار التأكيد',active:'مؤكد',completed:'مكتمل',cancelled:'ملغي'};
export async function RegistrationRoster({offering}:{offering:string}){
  const {db}=await requireStaff('registrations.manage');
  const {data,error}=await db.rpc('registration_roster',{target_offering:offering});
  if(error||!Array.isArray(data))throw new Error('Registration roster unavailable');
  return <section className="panel"><h2>سجل التسجيلات</h2>{data.length?<div className="product-table-wrap" tabIndex={0} role="region" aria-label="جدول، مرّر أفقيًا لرؤية بقية الأعمدة"><table className="product-table"><thead><tr><th scope="col">المتدرب</th><th scope="col">الحالة</th><th scope="col">تاريخ التسجيل</th></tr></thead><tbody>{(data as Row[]).map(row=><tr key={row.id}><td>{row.full_name||'اسم غير مسجل'}</td><td>{statuses[row.status]??'قيد المراجعة'}</td><td>{formatMakkahDate(row.created_at,true)}</td></tr>)}</tbody></table></div>:<p>لا توجد تسجيلات لهذه الدفعة.</p>}</section>;
}
