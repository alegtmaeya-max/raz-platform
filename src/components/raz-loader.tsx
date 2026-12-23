// The platform's preloader: the mark from the logo, growing stem by stem from the right, then the dot lands on top.
// CSS only (a server component), so it moves while the page is still streaming. With reduced motion the full mark shows, still.
import './raz-loader.css';

// Drawn over public/raz-logo.png, in that image's own coordinates. Each stem is three shades stacked from the top down.
const FOOT_LEFT = 'C765 1430 718 1360 712 1283';
const FOOT_RIGHT = 'L1253 1170C1255 1240 1254 1290 1248 1335C1230 1405 1160 1445 1062 1468C1100 1420 1135 1370 1137 1290';

/** In the order they grow: right, middle, left. */
const STEMS: [string, string][][] = [
  [['#6ec5d1', `M1136 690C1150 535 1275 411 1430 411C1452 411 1470 413 1487 417C1345 485 1250 625 1249 790${FOOT_RIGHT}Z`],
    ['#89ced9', `M1137 673C1195 718 1238 790 1250 870${FOOT_RIGHT}Z`],
    ['#a9dbe5', `M1137 975C1195 1022 1235 1085 1250 1157${FOOT_RIGHT}Z`]],
  [['#4690b3', 'M914 452C926 265 1088 93 1300 93C1330 93 1355 95 1375 99C1190 190 1062 360 1060 565L1060 1230C1055 1330 1000 1420 914 1485Z'],
    ['#5ea1c0', 'M919 400C990 460 1040 540 1060 625L1060 1230C1055 1330 1000 1420 914 1485L914 452C915 433 916 416 919 400Z'],
    ['#6eaecb', 'M914 848C985 900 1040 975 1060 1058L1060 1230C1055 1330 1000 1420 914 1485Z']],
  [['#4690b3', `M470 420C495 415 520 413 545 414C700 425 815 535 825 690L825 1477${FOOT_LEFT}L711 780C705 620 610 490 470 420Z`],
    ['#67a7c5', `M711 866C722 785 765 720 825 673L825 1477${FOOT_LEFT}Z`],
    ['#79b6d0', `M712 1170C722 1090 765 1025 825 975L825 1477${FOOT_LEFT}Z`]],
];

export function RazLoader({ label }: { label: string }) {
  return <div className="raz-loader" role="status">
    <svg viewBox="450 60 1060 1450" aria-hidden="true" focusable="false">
      {STEMS.map((shades, index) => <g className="raz-stem" style={{ animationDelay: `${index * .14}s` }} key={index}>
        {shades.map(([fill, d]) => <path key={d} fill={fill} d={d} />)}
      </g>)}
      <ellipse className="raz-dot" cx="743" cy="334" rx="78" ry="80" fill="#7dc7d1" />
    </svg>
    <span className="visually-hidden">{label}</span>
  </div>;
}
