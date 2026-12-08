// Anonymous boundaries only. Never use provider credentials or claim signed-in E2E.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
const id='00000000-0000-4000-8000-000000000099';
let passed=0;
for(const enabled of [false,true]){
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!/SUPABASE|DATABASE|POSTGRES|TURNSTILE|PHONE_AUTH|PASSWORD|TOKEN|SECRET/i.test(key)));
  env.RAZ_PRODUCT_MODULES_ENABLED=String(enabled);
  const child=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port','4181'],{env,stdio:['ignore','pipe','pipe']});
  const exit=once(child,'exit');let timer;
  try{
    await new Promise((resolve,reject)=>{timer=setTimeout(()=>reject(new Error('Product server did not start')),15000);child.stdout.on('data',data=>{if(data.toString().includes('Ready')){clearTimeout(timer);resolve();}});child.once('error',reject);child.once('exit',()=>reject(new Error('Product server exited')));});
    const cases=enabled?[
      ['/help','/access'],[`/help/${id}`,'/access'],[`/enroll/${id}`,`/access?next=${encodeURIComponent(`/enroll/${id}`)}`],[`/my-courses/${id}/learn`,'/access'],
      ['/admin/operations','/staff/access'],[`/admin/operations/${id}`,'/staff/access'],[`/admin/operations/${id}/report`,'/staff/access'],
      ['/admin/support','/staff/access'],[`/admin/support/${id}`,'/staff/access'],[`/trainer/learning/${id}`,'/staff/access'],
      [`/my-courses/${id}/assignments/${id}`,'/access'],[`/admin/operations/${id}/assignments/${id}`,'/staff/access'],[`/trainer/learning/${id}/assignments/${id}`,'/staff/access'],
      ['/my-courses/certificates','/access'],[`/my-courses/certificates/${id}`,'/access'],
      ['/admin/certificates','/staff/access'],['/admin/certificates/offerings','/staff/access'],[`/admin/certificates/offerings/${id}`,'/staff/access'],[`/admin/certificates/${id}`,'/staff/access'],['/admin/certificates/templates','/staff/access'],['/admin/certificates/rules','/staff/access'],
    ]:[['/help',null],['/verify',null],['/my-courses/certificates',null],[`/enroll/${id}`,null],[`/my-courses/${id}/learn`,null],[`/my-courses/${id}/assignments/${id}`,null],[`/admin/operations/${id}/report`,null],['/admin/certificates',null],['/admin/certificates/offerings',null],[`/admin/certificates/${id}`,null],['/admin/certificates/templates',null],['/admin/certificates/rules',null],[`/certificate-assets/${id}`,null]];
    for(const [path,location] of cases){
      const response=await fetch(`http://127.0.0.1:4181${path}`,{redirect:'manual',signal:AbortSignal.timeout(10000)});const body=await response.text();
      assert.match(response.headers.get('cache-control')??'',/no-store/);
      if(location){
        if(response.status===200){const meta=body.match(/<meta[^>]*id="__next-page-redirect"[^>]*>/)?.[0]??'';assert.ok(meta.includes(`url=${location}"`),path);}
        else {assert.equal(response.status,307,path);assert.equal(response.headers.get('location'),location,path);}
      }else if(response.status===200){
        // A notFound raised by a streamed Server Component keeps the already-sent
        // 200 header; verify Next's explicit 404 boundary and crawler exclusion.
        assert.match(body,/NEXT_HTTP_ERROR_FALLBACK;404/,path);
        assert.match(body,/<meta[^>]*name="robots"[^>]*content="noindex"/,path);
      }else assert.equal(response.status,404,path);
      assert.doesNotMatch(body,/<textarea[^>]*name="body"|name="accepted"|name="answer_0"|name="interval_start"|name="request_id"/);
      passed++;console.log(`PASS product-${enabled?'enabled':'disabled'} ${path}`);
    }
    // PDF downloads never answer anonymously: no PDF bytes, never cached, 404 while the product modules are off.
    for(const path of [`/my-courses/certificates/${id}/pdf`,`/admin/certificates/${id}/pdf`,`/admin/certificates/pdf?offering=${id}&part=1`]){
      const response=await fetch(`http://127.0.0.1:4181${path}`,{redirect:'manual',signal:AbortSignal.timeout(10000)});const body=await response.text();
      assert.equal(response.status,enabled?401:404,path);assert.match(response.headers.get('cache-control')??'',/no-store/,path);
      assert.doesNotMatch(response.headers.get('content-type')??'',/pdf/,path);assert.doesNotMatch(body,/^%PDF/,path);
      passed++;console.log(`PASS product-${enabled?'enabled':'disabled'} ${path.split('?')[0]}`);
    }
    if(enabled){
      // Public verification works anonymously and never leaks a lookup result without a database.
      for(const [query,text] of [['code=not-a-code','صيغة الرمز غير صحيحة'],[`code=${'A'.repeat(32)}`,'تعذر التحقق الآن'],['code=7M3K-Q9T2-V8ZA','تعذر التحقق الآن']]){
        const response=await fetch(`http://127.0.0.1:4181/verify?${query}`,{redirect:'manual',signal:AbortSignal.timeout(10000)});const body=await response.text();
        assert.equal(response.status,200);assert.match(response.headers.get('cache-control')??'',/no-store/);assert.ok(body.includes(text),query);
        assert.match(body,/<meta[^>]*name="robots"[^>]*content="noindex/);
        passed++;console.log(`PASS product-enabled /verify?${query.slice(0,10)}`);
      }
    }
  }finally{clearTimeout(timer);if(child.exitCode===null&&child.signalCode===null)child.kill('SIGTERM');await exit;}
}
console.log(`PASS ${passed} product HTTP boundaries`);
