-- Package 13: realistic scale fixture for EXPLAIN ANALYZE of the heaviest functions.
-- 50 courses, 150 offerings (past, running, upcoming), 1800 sessions, 20 trainers, 1500 learners, 3000 enrollments,
-- 20000 attendance records, deliveries for every past session. Fictional values; run ONLY on a disposable database
-- (CI's native PostgreSQL or PGlite), never on dev, qa or production. Accounts use the 9xxx UUID range.
insert into private.training_categories(id,name,slug) values ('50000000-0000-4000-9000-000000000001','Scale category','scale-category');

insert into auth.users(id,email,email_confirmed_at)
  select ('00000000-0000-4000-9000-'||lpad(i::text,12,'0'))::uuid,'scale'||i||'@example.test',now() from generate_series(1,1520) i;
update public.profiles set full_name='متدرب '||right(id::text,4) where id::text like '00000000-0000-4000-9000-%';

-- Trainers are the last 20 accounts.
insert into private.training_trainers(id,display_name,user_id)
  select ('60000000-0000-4000-9000-'||lpad(i::text,12,'0'))::uuid,'مدرب '||i,('00000000-0000-4000-9000-'||lpad((1500+i)::text,12,'0'))::uuid from generate_series(1,20) i;
insert into private.staff_role_grants(user_id,role_name,granted_by,grant_reason)
  select user_id,'trainer',null,'Scale fixture trainer' from private.training_trainers where id::text like '60000000-0000-4000-9000-%';

insert into public.courses(id,slug,title,summary,outcomes,audience,category_id,status)
  select ('10000000-0000-4000-9000-'||lpad(i::text,12,'0'))::uuid,'scale-course-'||i,'دورة تجريبية '||i,
    'Synthetic performance fixture only',array['Synthetic outcome'],'Synthetic audience','50000000-0000-4000-9000-000000000001','published' from generate_series(1,50) i;

-- 150 offerings, three per course, starting every day from 100 days ago: about two thirds have started.
insert into public.offerings(id,course_id,starts_at,ends_at,registration_opens_at,registration_closes_at,delivery_mode,price_halalas,capacity,status,completion_requirements)
  select ('20000000-0000-4000-9000-'||lpad(i::text,12,'0'))::uuid,('10000000-0000-4000-9000-'||lpad(((i-1)%50+1)::text,12,'0'))::uuid,
    date_trunc('day',now())-interval '100 days'+i*interval '1 day'+interval '9 hours',
    date_trunc('day',now())-interval '100 days'+i*interval '1 day'+interval '9 hours'+interval '14 days',
    date_trunc('day',now())-interval '160 days'+i*interval '1 day',
    date_trunc('day',now())-interval '100 days'+i*interval '1 day'+interval '8 hours',
    'online',0,40,'published','Synthetic completion requirements' from generate_series(1,150) i;
select private.training_terms_snapshot(id) from public.offerings where id::text like '20000000-0000-4000-9000-%';

-- Twelve two-hour sessions per offering, one a day.
insert into private.training_sessions(offering_id,title,starts_at,ends_at)
  select o.id,'جلسة '||s,o.starts_at+(s-1)*interval '1 day',o.starts_at+(s-1)*interval '1 day'+interval '2 hours'
  from public.offerings o cross join generate_series(1,12) s where o.id::text like '20000000-0000-4000-9000-%';

-- offering_trainers.trainer_id is the trainer's account (user_id).
insert into private.offering_trainers(offering_id,trainer_id,assigned_by,reason)
  select o.id,('00000000-0000-4000-9000-'||lpad((1500+(row_number() over (order by o.id)-1)%20+1)::text,12,'0'))::uuid,
    '00000000-0000-4000-9000-000000001501','Scale fixture'
  from public.offerings o where o.id::text like '20000000-0000-4000-9000-%';

-- 3000 enrollments: each of the 1500 learners in two offerings (20 per offering).
insert into public.enrollments(learner_id,offering_id,status,accepted_terms_version_id,created_at)
  select ('00000000-0000-4000-9000-'||lpad(l::text,12,'0'))::uuid,o.id,
    case when o.ends_at<now() then (case when l%10=0 then 'cancelled' else 'completed' end) else (case when l%7=0 then 'pending' else 'active' end) end,
    o.terms_version_id,o.registration_opens_at+interval '1 day'
  from generate_series(1,1500) l cross join lateral (values (((l-1)%150)+1),(((l+74)%150)+1)) pick(n)
  join public.offerings o on o.id=('20000000-0000-4000-9000-'||lpad(pick.n::text,12,'0'))::uuid;

-- Deliveries for every session that has ended; one in nine was ended an hour early.
insert into private.session_deliveries(session_id,trainer_user_id,started_at,ended_at,ended_early)
  select s.id,t.user_id,s.starts_at,
    case when abs(hashtext(s.id::text))%9=0 then s.starts_at+interval '1 hour' else s.ends_at end,abs(hashtext(s.id::text))%9=0
  from private.training_sessions s
  join private.offering_trainers ot on ot.offering_id=s.offering_id and ot.revoked_at is null
  join private.training_trainers t on t.user_id=ot.trainer_id
  where s.ends_at<now() and s.offering_id::text like '20000000-0000-4000-9000-%';

-- 20000 attendance records on sessions that have ended, for enrollments that were not cancelled.
insert into private.learning_attendance(enrollment_id,session_id,intervals,attended_seconds,scheduled_seconds,session_version)
  select e.id,s.id,'[]'::jsonb,(7200*(50+(abs(hashtext(e.id::text||s.id::text))%51))/100),7200,s.version
  from public.enrollments e join private.training_sessions s on s.offering_id=e.offering_id
  where s.ends_at<now() and e.status<>'cancelled' and e.offering_id::text like '20000000-0000-4000-9000-%'
  order by s.starts_at desc, e.id limit 20000;

-- Variety the real data will have: attendance recorded against an older session version, issued certificates.
update private.learning_attendance set session_version=session_version+1 where abs(hashtext(enrollment_id::text||session_id::text))%50=0;
insert into private.certificates(enrollment_id,verification_code,snapshot,issued_by)
  select e.id,upper(md5(e.id::text)),'{}'::jsonb,'00000000-0000-4000-9000-000000001501' from public.enrollments e
  where e.status='completed' and abs(hashtext(e.id::text))%8=0;
analyze;
