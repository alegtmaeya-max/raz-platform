import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dateParts, homeCards, upcomingTickets } from '../src/lib/public-home';
import type { Course } from '../src/lib/catalog-data';

const course = (id: string, startsAt: string | null, extra: Partial<Course> = {}): Course => ({
  id, slug: `course-${id}`, title: `دورة ${id}`, summary: 'ملخص', outcomes: [],
  next_offering: startsAt ? { id: `o-${id}`, starts_at: startsAt, price_halalas: 0, delivery_mode: 'online' } : null, ...extra,
});

test('tickets: nearest dated courses first, undated courses never get a ticket, at most three', () => {
  const courses = [course('a', '2099-07-20T09:00:00Z'), course('b', null), course('c', '2099-07-10T09:00:00Z'), course('d', '2099-08-01T09:00:00Z'), course('e', '2099-09-01T09:00:00Z')];
  assert.deepEqual(upcomingTickets(courses, {}).map(ticket => ticket.id), ['c', 'a', 'd']);
});

test('tickets: seat text only from a real seat figure, otherwise the price', () => {
  const courses = [course('a', '2099-07-10T09:00:00Z')];
  assert.equal(upcomingTickets(courses, {})[0].note, 'مجانية');
  const extras = { a: { cover_path: null, sessions: null, hours: null, seats_left: 3, rating: null } };
  const ticket = upcomingTickets(courses, extras)[0];
  assert.equal(ticket.scarce, true);
  assert.match(ticket.note, /متبقٍ/);
  const full = upcomingTickets(courses, { a: { ...extras.a, seats_left: 0 } })[0];
  assert.equal(full.note, 'اكتملت المقاعد');
});

test('dateParts: day and month in Makkah time with Western digits, bad dates give nothing', () => {
  assert.equal(dateParts('not a date'), null);
  const parts = dateParts('2099-07-10T22:30:00Z');
  assert.equal(parts?.day, '11', 'after 21:00 UTC the Makkah date is already the next day');
  assert.ok(parts?.month);
});

test('cards: at most five, a course without a date says so and carries no seat or price text', () => {
  const courses = ['a', 'b', 'c', 'd', 'e', 'f'].map(id => course(id, id === 'b' ? null : '2099-07-10T09:00:00Z'));
  const cards = homeCards(courses, {}, () => '/covers/default-1.svg');
  assert.equal(cards.length, 5);
  assert.equal(cards[1].next, null);
  assert.equal(cards[1].price, null);
  assert.equal(cards[1].seats, null);
});

test('the home page keeps the links and search every visitor path depends on', () => {
  const page = readFileSync(new URL('../src/app/page.tsx', import.meta.url), 'utf8');
  for (const needle of ['action="/courses"', 'name="q"', 'href="/my-courses"', 'href="/help"', 'action="/verify"', 'name="code"', 'id="how"', '/courses?category=']) assert.ok(page.includes(needle), needle);
  assert.equal((page.match(/<h1/g) ?? []).length, 1, 'one h1');
  assert.ok(!page.includes('·'));
});
