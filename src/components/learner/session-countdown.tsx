'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { untilLabel } from '@/lib/learner/dashboard';

/** «تبدأ بعد ٢ ساعتين و١٥ دقيقة» that follows the clock, and re-reads the page when the join window opens, the session starts or it ends (so the link appears without a reload). */
export function SessionCountdown({ nowIso, opensAt, startsAt, endsAt }: { nowIso: string; opensAt: string; startsAt: string; endsAt: string }) {
  const router = useRouter();
  const offset = Date.parse(nowIso) - Date.now(); // the server's clock, not the phone's
  const [now, setNow] = useState(() => Date.parse(nowIso));
  useEffect(() => {
    const marks = [Date.parse(opensAt), Date.parse(startsAt), Date.parse(endsAt)];
    let last = Date.now() + offset;
    const timer = setInterval(() => {
      const current = Date.now() + offset;
      setNow(current);
      if (marks.some(mark => last < mark && current >= mark)) router.refresh();
      last = current;
    }, 15_000);
    return () => clearInterval(timer);
  }, [offset, opensAt, startsAt, endsAt, router]);
  const start = Date.parse(startsAt), end = Date.parse(endsAt);
  const text = now >= end ? 'انتهت الجلسة' : now >= start ? 'الجلسة جارية الآن' : `تبدأ ${untilLabel(start, now) ?? 'الآن'}`;
  return <span className="num learner-countdown">{text}</span>;
}
