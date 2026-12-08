-- Package 6d (8 Dec 2026): delivering certificates.
--  * private.certificate_bulk_read: the issued certificates of one offering in parts of up to 50, for the printable PDF file. Staff with
--    certificates.issue only; audited; rate limited. Revoked certificates are not part of a print file.
--  * private.certificate_resend: queues the «صدرت شهادتك» notice again for one issued certificate (the first notice is queued by the existing
--    trigger when the certificate is issued). Reason required, at most 3 per certificate per 24 hours, each send has its own dedupe key, audited.
--  * private.certificate_offering_info now also returns how many certificates are issued, so the page can offer one print file per 50.
-- Nothing here changes a certificate: certificates stay immutable.
begin;

create function private.certificate_bulk_read(target_offering uuid,part_number integer default 1,part_size integer default 50) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare total integer; rows jsonb;
begin
  if not private.has_permission('certificates.issue') then raise exception 'Certificate administration denied' using errcode='42501'; end if;
  if target_offering is null or part_number is null or part_size is null or part_size<1 or part_size>50 or part_number<1 or part_number>200 then
    raise exception 'Invalid print request' using errcode='22023';
  end if;
  if not exists(select 1 from public.offerings where id=target_offering) then raise exception 'Offering unavailable' using errcode='22023'; end if;
  if (select count(*) from private.audit_events a where a.actor_id=auth.uid() and a.action='certificate.bulk_pdf' and a.created_at>now()-interval '10 minutes')>=10 then
    raise exception 'Print file temporarily limited' using errcode='PT429';
  end if;
  select count(*) into total from private.certificates c join public.enrollments e on e.id=c.enrollment_id where e.offering_id=target_offering and c.status='issued';
  select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'status',x.status,'certificate_number',x.certificate_number,'verification_code',x.verification_code,
      'issued_at',x.issued_at,'revoked_at',x.revoked_at,'snapshot',x.snapshot-'eligibility') order by x.issued_at,x.id),'[]'::jsonb) into rows from (
    select c.id,c.status,c.certificate_number,c.verification_code,c.issued_at,c.revoked_at,c.snapshot
    from private.certificates c join public.enrollments e on e.id=c.enrollment_id
    where e.offering_id=target_offering and c.status='issued'
    order by c.issued_at,c.id limit part_size offset (part_number-1)*part_size) x;
  perform private.write_audit('certificate.bulk_pdf',null,'تنزيل ملف طباعة الشهادات',
    jsonb_build_object('offering_id',target_offering,'part',part_number,'part_size',part_size,'count',jsonb_array_length(rows)));
  return jsonb_build_object('total',total,'part',part_number,'part_size',part_size,'parts',greatest(1,(total+part_size-1)/part_size),'certificates',rows);
end;
$$;

create function private.certificate_resend(target_certificate uuid,reason text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare clean_reason text; cert private.certificates%rowtype; sent integer; the_learner uuid; the_offering uuid; the_title text;
begin
  perform private.lock_training_mutation('certificates.issue');
  clean_reason:=private.require_reason(reason);
  select * into cert from private.certificates where id=target_certificate for update;
  if not found then raise exception 'Certificate unavailable' using errcode='22023'; end if;
  if cert.status<>'issued' then raise exception 'Certificate is not issued' using errcode='23514'; end if;
  select count(*) into sent from private.audit_events a where a.action='certificate.resent' and a.details->>'certificate_id'=cert.id::text and a.created_at>now()-interval '24 hours';
  if sent>=3 then raise exception 'Resend limit reached' using errcode='PT429'; end if;
  select count(*)+1 into sent from private.audit_events a where a.action='certificate.resent' and a.details->>'certificate_id'=cert.id::text;
  select e.learner_id,e.offering_id,c.title into the_learner,the_offering,the_title
    from public.enrollments e join public.offerings o on o.id=e.offering_id join public.courses c on c.id=o.course_id where e.id=cert.enrollment_id;
  perform private.notification_enqueue(the_learner,'certificate_issued','certificate:'||cert.id||':resend:'||sent,
    jsonb_build_object('offering_id',the_offering,'course_title',the_title));
  perform private.write_audit('certificate.resent',the_learner,clean_reason,jsonb_build_object('certificate_id',cert.id,'enrollment_id',cert.enrollment_id,'resend_number',sent));
  return jsonb_build_object('resend_number',sent);
end;
$$;

-- Offering heading data gains the number of issued certificates.
create or replace function private.certificate_offering_info(target uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  if not private.has_permission('certificates.issue') then raise exception 'Certificate administration denied' using errcode='42501'; end if;
  select jsonb_build_object('id',o.id,'course_title',c.title,'starts_at',o.starts_at,'ends_at',o.ends_at,'ended',o.ends_at<=statement_timestamp(),'status',o.status,
      'rule',private.certificate_rule_for(o.id),
      'issued',(select count(*) from private.certificates x join public.enrollments e on e.id=x.enrollment_id where e.offering_id=o.id and x.status='issued'))
    into result from public.offerings o join public.courses c on c.id=o.course_id where o.id=target;
  if result is null then raise exception 'Offering unavailable' using errcode='22023'; end if;
  return result;
end;
$$;

create function public.certificate_bulk_read(target_offering uuid,part_number integer default 1,part_size integer default 50) returns jsonb
  language sql volatile set search_path='' as $$ select private.certificate_bulk_read(target_offering,part_number,part_size); $$;
create function public.certificate_resend(target_certificate uuid,reason text) returns jsonb
  language sql volatile set search_path='' as $$ select private.certificate_resend(target_certificate,reason); $$;

revoke all on function
  private.certificate_bulk_read(uuid,integer,integer),private.certificate_resend(uuid,text),
  public.certificate_bulk_read(uuid,integer,integer),public.certificate_resend(uuid,text)
  from public,anon,authenticated,service_role;
grant execute on function
  private.certificate_bulk_read(uuid,integer,integer),private.certificate_resend(uuid,text),
  public.certificate_bulk_read(uuid,integer,integer),public.certificate_resend(uuid,text)
  to authenticated;
commit;
