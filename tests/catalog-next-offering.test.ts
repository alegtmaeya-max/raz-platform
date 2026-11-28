import test from 'node:test';
import assert from 'node:assert/strict';
import { productFixture } from './helpers/product';
import { asAnon } from './helpers/database';

const catalog = async (f: any) => (await f.db.query(`select public.training_catalog_page('','',null,null,'',12) as value`)).rows[0].value;

test('catalog cards carry the nearest upcoming published offering with its price; hidden when none qualifies', async () => {
  const f = await productFixture();
  try {
    await f.db.exec('reset role');
    await asAnon(f.db);
    let card = (await catalog(f)).courses.find((c: any) => c.id === f.course.id);
    assert.equal(card.next_offering.id, f.offering.id); assert.equal(card.next_offering.price_halalas, 0); assert.equal(card.next_offering.delivery_mode, 'online');
    assert.deepEqual(Object.keys(card.next_offering).sort(), ['delivery_mode', 'id', 'price_halalas', 'starts_at'], 'only public card fields');
    // A nearer, paid, published offering wins.
    await f.db.exec('reset role');
    await f.db.query(`insert into public.offerings(course_id,starts_at,ends_at,registration_opens_at,registration_closes_at,delivery_mode,location,price_halalas,capacity,attendance_threshold_bps,completion_requirements,status,version)
      select course_id,starts_at-interval '10 days',ends_at-interval '10 days',registration_opens_at,registration_closes_at-interval '10 days',delivery_mode,location,25000,capacity,attendance_threshold_bps,completion_requirements,'published',1 from public.offerings where id=$1`, [f.offering.id]);
    await asAnon(f.db);
    card = (await catalog(f)).courses.find((c: any) => c.id === f.course.id);
    assert.equal(card.next_offering.price_halalas, 25000);
    // Drafts, closed and finished offerings never appear on the card.
    await f.db.exec('reset role');
    await f.db.query(`update public.offerings set status='closed' where course_id=$1`, [f.course.id]);
    await asAnon(f.db);
    card = (await catalog(f)).courses.find((c: any) => c.id === f.course.id);
    assert.equal(card.next_offering, null);
  } finally { await f.db.close(); }
});
