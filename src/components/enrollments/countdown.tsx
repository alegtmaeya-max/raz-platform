'use client';
import { useEffect, useState } from 'react';
import { registrationLine, type StateInput } from '@/lib/enrollments/rules';

type Props = Omit<StateInput, 'now'> & { serverNow: string };

/**
 * The registration line («يُغلق بعد يومين و٥ ساعات»). The first paint uses the server's clock; afterwards the browser only measures elapsed time
 * from that moment (so a wrong device clock cannot change what is shown) and refreshes every minute.
 */
export function RegistrationCountdown(props: Props) {
  const { serverNow, ...input } = props;
  const [text, setText] = useState(() => registrationLine({ ...input, now: new Date(serverNow) }));
  useEffect(() => {
    const loaded = performance.now(), base = new Date(serverNow).getTime();
    const tick = () => setText(registrationLine({ ...input, now: new Date(base + (performance.now() - loaded)) }));
    tick();
    const timer = window.setInterval(tick, 60_000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverNow, input.status, input.opens, input.closes, input.capacity, input.occupied]);
  return <span className="enrollment-countdown">{text}</span>;
}
