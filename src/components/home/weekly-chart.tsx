import { barGeometry, digits, weekEndLabel, type WeekPoint } from '@/lib/home/metrics';

// Twelve consecutive 7-day windows of new enrollments. The drawing carries no text (so it scales without shrinking type); the
// numbers are in the labels under it and in a table for assistive technology. Latest week at the left, the oldest at the right.
export function WeeklyChart({ weeks }: { weeks: WeekPoint[] }) {
  const W = 720, H = 180;
  const bars = barGeometry(weeks.map(week => week.count), W, H);
  const peak = Math.max(...weeks.map(week => week.count));
  const total = weeks.reduce((sum, week) => sum + week.count, 0);
  const last = weeks[weeks.length - 1], first = weeks[0];
  return <figure className="home-chart">
    <figcaption><strong>التسجيلات في آخر 12 أسبوعًا</strong><span>{digits(total)} تسجيلًا، وأعلى أسبوع {digits(peak)}</span></figcaption>
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`رسم أعمدة: ${digits(total)} تسجيلًا في آخر 12 أسبوعًا، الأسبوع الأخير ${digits(last.count)}. التفاصيل في الجدول التالي.`}>
      <line x1="0" x2={W} y1={H} y2={H} className="home-chart-base" />
      {bars.map((bar, index) => <rect key={index} x={bar.x} y={bar.y} width={bar.width} height={bar.height} rx="3" className={index === bars.length - 1 ? 'home-chart-bar latest' : 'home-chart-bar'} />)}
    </svg>
    <div className="home-chart-axis" aria-hidden="true"><span>{weekEndLabel(first.ends_at)}</span><span>{weekEndLabel(last.ends_at)}، {digits(last.count)}</span></div>
    {/* The clip must sit on a block wrapper: a table ignores width:1px and adds scroll width at 360px. */}
    <div className="visually-hidden"><table><caption>عدد التسجيلات الجديدة في كل أسبوع، من الأحدث إلى الأقدم</caption>
      <thead><tr><th scope="col">الأسبوع</th><th scope="col">التسجيلات</th></tr></thead>
      <tbody>{[...weeks].reverse().map(week => <tr key={week.ends_at}><th scope="row">{weekEndLabel(week.ends_at)}</th><td>{digits(week.count)}</td></tr>)}</tbody></table></div>
  </figure>;
}
