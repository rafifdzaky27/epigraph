/**
 * Pictures of the invented novel "The Lamp on Gull Rock" for the screenshots in the README. Real fan art, covers
 * and drawings may not enter this repository, so these are drawn here as SVG.
 */

const INK = '#0d1420';
const LAMP = '#ffc766';

/** The same numbers in every run, so that a picture changes only with this file. */
const random = (seed: number) => () => {
  const next = (seed * 48_271) % 2_147_483_647;
  seed = next;
  return next / 2_147_483_647;
};

const stars = (width: number, height: number, count: number, seed: number) => {
  const next = random(seed);
  return Array.from({ length: count }, () => {
    const y = next() * height;
    const bright = (1 - y / height) * (0.25 + next() * 0.7);
    return `<circle cx="${next() * width}" cy="${y}" r="${0.7 + next() * 1.6}" fill="#dfe9f5" opacity="${bright}"/>`;
  }).join('');
};

const waves = (width: number, top: number, bottom: number, seed: number, color = '#8fb8c9') => {
  const next = random(seed);
  const lines: string[] = [];
  for (let y = top + 6; y < bottom; y += 7 + (y - top) * 0.07) {
    const near = (y - top) / (bottom - top);
    for (let n = 0; n < 7; n += 1) {
      const x = next() * width;
      const long = (20 + next() * 90) * (0.4 + near);
      lines.push(
        `<path d="M${x} ${y} q${long / 2} ${-2 - near * 5} ${long} 0" stroke="${color}" stroke-width="${0.8 + near * 1.8}" opacity="${0.08 + next() * 0.24}" fill="none" stroke-linecap="round"/>`,
      );
    }
  }
  return lines.join('');
};

const picture = (width: number, height: number, defs: string, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
<defs>
<filter id="soft" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="22"/></filter>
<filter id="mist" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="9"/></filter>
<filter id="grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" seed="7"/><feColorMatrix values="0 0 0 0 0.75  0 0 0 0 0.75  0 0 0 0 0.75  0 0 0 0.55 -0.16"/></filter>
<radialGradient id="glow"><stop offset="0" stop-color="#fff0c4"/><stop offset=".18" stop-color="${LAMP}" stop-opacity=".85"/><stop offset=".5" stop-color="#e88f3c" stop-opacity=".25"/><stop offset="1" stop-color="#e88f3c" stop-opacity="0"/></radialGradient>
<radialGradient id="edge" cx=".5" cy=".45" r=".8"><stop offset=".55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".5"/></radialGradient>
${defs}
</defs>
${body}
<rect width="${width}" height="${height}" filter="url(#grain)" opacity=".16"/>
<rect width="${width}" height="${height}" fill="url(#edge)"/>
</svg>`;

const down = (id: string, ...colors: string[]) =>
  `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">${colors
    .map((color, n) => `<stop offset="${n / (colors.length - 1)}" stop-color="${color}"/>`)
    .join('')}</linearGradient>`;

/** Gull Rock with its lighthouse. `x`, `y`: the middle of the lamp. */
const lighthouse = (x: number, y: number, size: number, isLit = true) => {
  const p = (n: number) => n * size;
  return `
${
  isLit
    ? `<path d="M${x} ${y} L${x - p(2400)} ${y - p(400)} L${x - p(2400)} ${y + p(107)} Z" fill="#ffdc96" opacity=".16" filter="url(#mist)"/>
<path d="M${x} ${y} L${x + p(2400)} ${y - p(293)} L${x + p(2400)} ${y + p(187)} Z" fill="#ffdc96" opacity=".13" filter="url(#mist)"/>`
    : ''
}
<path d="M${x - p(210)} ${y + p(345)} L${x - p(170)} ${y + p(285)} L${x - p(120)} ${y + p(262)} L${x - p(85)} ${y + p(215)} L${x - p(30)} ${y + p(196)} L${x + p(45)} ${y + p(200)} L${x + p(80)} ${y + p(236)} L${x + p(130)} ${y + p(250)} L${x + p(165)} ${y + p(300)} L${x + p(225)} ${y + p(345)} Z" fill="#141d2a"/>
<path d="M${x - p(120)} ${y + p(262)} L${x - p(85)} ${y + p(215)} L${x - p(30)} ${y + p(196)} L${x - p(52)} ${y + p(250)} L${x - p(95)} ${y + p(300)} Z" fill="#2b3a4c"/>
<path d="M${x + p(45)} ${y + p(200)} L${x + p(80)} ${y + p(236)} L${x + p(130)} ${y + p(250)} L${x + p(90)} ${y + p(290)} L${x + p(40)} ${y + p(262)} Z" fill="#223042"/>
<path d="M${x - p(20)} ${y + p(16)} L${x + p(20)} ${y + p(16)} L${x + p(31)} ${y + p(206)} L${x - p(31)} ${y + p(206)} Z" fill="#cfc6b4"/>
<path d="M${x + p(3)} ${y + p(16)} L${x + p(20)} ${y + p(16)} L${x + p(31)} ${y + p(206)} L${x + p(6)} ${y + p(206)} Z" fill="#8f8a83"/>
<path d="M${x - p(22.5)} ${y + p(62)} L${x + p(22.5)} ${y + p(62)} L${x + p(24.5)} ${y + p(96)} L${x - p(24.5)} ${y + p(96)} Z" fill="#8d3f35"/>
<path d="M${x - p(27)} ${y + p(138)} L${x + p(27)} ${y + p(138)} L${x + p(29)} ${y + p(172)} L${x - p(29)} ${y + p(172)} Z" fill="#8d3f35"/>
<rect x="${x - p(29)}" y="${y + p(9)}" width="${p(58)}" height="${p(8)}" fill="${INK}"/>
<rect x="${x - p(15)}" y="${y - p(17)}" width="${p(30)}" height="${p(27)}" fill="${isLit ? '#fff1c9' : '#33455a'}"/>
<path d="M${x - p(20)} ${y - p(16)} L${x} ${y - p(38)} L${x + p(20)} ${y - p(16)} Z" fill="${INK}"/>
${isLit ? `<circle cx="${x}" cy="${y - p(3)}" r="${p(130)}" fill="url(#glow)" opacity=".85"/>` : ''}`;
};

const night = down('sky', '#0a1020', '#182a40', '#3a5265', '#7a7a72');
const sea = down('sea', '#2b4a58', '#122430', '#0a141d');

/** Somebody small and far away, seen from behind. `y` is where the feet stand. */
const walker = (x: number, y: number, size: number, coat: string, hair: string) => {
  const p = (n: number) => n * size;
  return `<ellipse cx="${x}" cy="${y}" rx="${p(26)}" ry="${p(4)}" fill="#000" opacity=".35"/>
<path d="M${x - p(9)} ${y} L${x - p(8)} ${y - p(34)} L${x + p(8)} ${y - p(34)} L${x + p(11)} ${y} L${x + p(4)} ${y} L${x} ${y - p(22)} L${x - p(3)} ${y} Z" fill="#151a24"/>
<path d="M${x - p(17)} ${y - p(26)} Q${x - p(15)} ${y - p(74)} ${x} ${y - p(78)} Q${x + p(15)} ${y - p(74)} ${x + p(17)} ${y - p(26)} Z" fill="${coat}"/>
<path d="M${x + p(1)} ${y - p(78)} Q${x + p(15)} ${y - p(74)} ${x + p(17)} ${y - p(26)} L${x + p(8)} ${y - p(26)} Z" fill="#ffd28a" opacity=".35"/>
<circle cx="${x}" cy="${y - p(90)}" r="${p(13)}" fill="${hair}"/>`;
};

const stones = (width: number, top: number, bottom: number, seed: number) => {
  const next = random(seed);
  const all: string[] = [];
  for (let y = top; y < bottom; y += 5 + (y - top) * 0.12) {
    const near = (y - top) / (bottom - top);
    const half = width * (0.045 + near * 0.32);
    for (let n = 0; n < 7; n += 1) {
      const x = width * (0.56 - near * 0.12) + (next() * 2 - 1) * half;
      const r = (5 + next() * 10) * (0.35 + near * 3);
      const light = 150 + Math.round(next() * 70);
      all.push(
        `<ellipse cx="${x}" cy="${y}" rx="${r}" ry="${r * 0.42}" fill="rgb(${light - 12},${light - 4},${light})" opacity=".9"/><ellipse cx="${x + r * 0.1}" cy="${y + r * 0.16}" rx="${r * 0.96}" ry="${r * 0.32}" fill="#33485a" opacity=".55"/>`,
      );
    }
  }
  return all.join('');
};

/** The two children on the way to the rock. */
export const lowWater = picture(
  1500,
  1000,
  night + sea,
  `<rect width="1500" height="640" fill="url(#sky)"/>${stars(1500, 420, 150, 11)}
<ellipse cx="900" cy="600" rx="900" ry="90" fill="#d9a56b" opacity=".28" filter="url(#soft)"/>
<rect y="596" width="1500" height="404" fill="url(#sea)"/>${waves(1500, 600, 1000, 5)}
${lighthouse(850, 262, 0.98)}
<path d="M842 610 L858 610 L930 1000 L760 1000 Z" fill="${LAMP}" opacity=".12" filter="url(#mist)"/>
${stones(1500, 612, 1000, 21)}
${walker(655, 850, 1.75, '#2f5a68', '#e8e6df')}${walker(745, 862, 1.4, '#7a3b30', '#5b3a26')}`,
);

export const cover = picture(
  1000,
  1500,
  night + sea,
  `<rect width="1000" height="1060" fill="url(#sky)"/>${stars(1000, 800, 170, 3)}
<ellipse cx="500" cy="1010" rx="620" ry="110" fill="#d9a56b" opacity=".3" filter="url(#soft)"/>
<rect y="1010" width="1000" height="490" fill="url(#sea)"/>${waves(1000, 1015, 1500, 9)}
${lighthouse(500, 560, 1.38)}
<path d="M488 1035 L512 1035 L590 1500 L410 1500 Z" fill="${LAMP}" opacity=".2" filter="url(#mist)"/>
<g font-family="Playfair Display, Georgia, serif" text-anchor="middle" fill="#f5ead4">
<text x="500" y="196" font-size="104" font-weight="600">The Lamp</text>
<text x="500" y="306" font-size="88" font-weight="600">on Gull Rock</text>
<text x="500" y="1400" font-size="38" letter-spacing="3">Harrow Quay, book one</text></g>`,
);

export const gullRock = picture(
  1000,
  1250,
  night + sea,
  `<rect width="1000" height="900" fill="url(#sky)"/>${stars(1000, 640, 130, 17)}
<ellipse cx="500" cy="860" rx="640" ry="90" fill="#d9a56b" opacity=".3" filter="url(#soft)"/>
<rect y="850" width="1000" height="400" fill="url(#sea)"/>${waves(1000, 855, 1250, 13)}
${lighthouse(520, 400, 1.35)}
<path d="M508 872 L532 872 L600 1250 L440 1250 Z" fill="${LAMP}" opacity=".2" filter="url(#mist)"/>`,
);

export const drownedStair = picture(
  1000,
  1250,
  down('rock', '#3b4a59', '#1b2632') + down('deep', '#1f4a55', '#071218'),
  `<rect width="1000" height="1250" fill="url(#rock)"/>
${Array.from({ length: 26 }, (_, n) => {
  const next = random(n * 97 + 5);
  const x = next() * 1000;
  const y = next() * 900;
  return `<path d="M${x} ${y} l${60 + next() * 130} ${-20 + next() * 50} l${-20 + next() * 40} ${50 + next() * 90} l${-120 - next() * 60} ${-10 + next() * 30} Z" fill="${next() > 0.5 ? '#4c5d6d' : '#222f3c'}" opacity="${0.25 + next() * 0.3}"/>`;
}).join('')}
<path d="M250 0 L760 0 L890 1250 L120 1250 Z" fill="#0f1822"/>
${Array.from({ length: 12 }, (_, n) => {
  const y = 90 + n * 62 + n * n * 1.6;
  const half = 215 + n * 13;
  const light = Math.max(0, 178 - n * 13);
  return `<path d="M${505 - half} ${y} L${505 + half} ${y} L${505 + half + 8} ${y + 26 + n} L${505 - half - 8} ${y + 26 + n} Z" fill="rgb(${light},${light + 6},${light + 10})"/><rect x="${497 - half}" y="${y + 26 + n}" width="${half * 2 + 16}" height="${34 + n * 2}" fill="rgb(${light * 0.36},${light * 0.42},${light * 0.5})"/>`;
}).join('')}
<path d="M150 850 L862 850 L890 1250 L120 1250 Z" fill="url(#deep)" opacity=".93"/>
<path d="M150 850 Q330 838 505 850 T862 850" stroke="#a9d3d9" stroke-width="4" fill="none" opacity=".7"/>
${waves(720, 865, 1240, 31, '#9fd0d6').replace(/M(\S+)/g, (_, x) => `M${Number(x) + 145}`)}
<ellipse cx="505" cy="60" rx="380" ry="170" fill="#ffd28a" opacity=".2" filter="url(#soft)"/>`,
);

const bird = (x: number, y: number, size: number) => `<g transform="translate(${x} ${y}) scale(${size})">
<ellipse cx="8" cy="402" rx="120" ry="14" fill="#000" opacity=".45"/>
<path d="M-22 300 L-28 396 M22 300 L30 396 M-28 396 l-26 8 M-28 396 l16 9 M30 396 l-20 9 M30 396 l28 7" stroke="#2a2f36" stroke-width="10" stroke-linecap="round"/>
<path d="M-18 -120 C40 -128 66 -84 52 -30 C44 6 74 40 92 104 C116 190 92 292 34 318 C-30 344 -92 300 -100 214 C-106 140 -62 84 -46 26 C-38 -8 -62 -26 -66 -60 C-70 -96 -48 -118 -18 -120 Z" fill="#75828d"/>
<path d="M20 -118 C58 -110 64 -76 52 -30 C44 6 74 40 92 104 C116 190 92 292 34 318 C70 250 74 170 40 100 C12 44 14 0 24 -34 C32 -66 32 -98 20 -118 Z" fill="#aab5bc"/>
<path d="M-92 180 C-60 120 -10 110 10 160 C32 220 10 290 -50 352 C-84 300 -104 236 -92 180 Z" fill="#48545f"/>
<path d="M-78 220 C-50 200 -22 200 0 214 M-72 256 C-48 238 -20 238 -4 250 M-62 292 C-46 280 -26 280 -14 288" stroke="#2f3a44" stroke-width="5" fill="none"/>
<path d="M-56 -78 C-110 -84 -160 -66 -176 -34 C-184 -14 -164 0 -142 -8 C-128 -16 -112 -30 -58 -44 Z" fill="#d9a24f"/>
<path d="M-58 -58 C-104 -58 -140 -44 -166 -18" stroke="#7d5420" stroke-width="5" fill="none"/>
<circle cx="-24" cy="-74" r="15" fill="#f4d083"/><circle cx="-26" cy="-74" r="8" fill="#11151b"/><circle cx="-29" cy="-78" r="2.6" fill="#fff"/>
<path d="M-6 -118 C4 -150 26 -160 44 -156 C30 -146 26 -132 24 -114 M12 -118 C28 -142 50 -144 64 -136 C48 -130 40 -122 34 -108" fill="#5c6873"/></g>`;

export const tollbird = picture(
  1000,
  1250,
  down('dusk', '#1b2c40', '#4c6370', '#b08a66') + sea,
  `<rect width="1000" height="840" fill="url(#dusk)"/>${stars(1000, 420, 60, 23)}
<circle cx="700" cy="560" r="330" fill="url(#glow)" opacity=".5"/>
<rect y="830" width="1000" height="420" fill="url(#sea)"/>${waves(1000, 836, 1100, 41)}
<path d="M0 1010 L250 960 L760 960 L1000 1000 L1000 1250 L0 1250 Z" fill="#26323e"/><path d="M250 960 L760 960 L800 1024 L210 1024 Z" fill="#8b98a1"/><path d="M210 1024 L800 1024 L800 1110 L210 1110 Z" fill="#46535f"/><path d="M170 1110 L850 1110 L880 1170 L140 1170 Z" fill="#6c7983"/>
${bird(520, 500, 1.22)}`,
);

interface Look {
  background: [string, string, string];
  /** Behind the person. */
  scene?: string;
  skin: string;
  shade: string;
  hair: string;
  /** Behind and before the face. */
  back?: string;
  front: string;
  coat: string;
  coatShade: string;
  extra?: string;
  brow?: string;
  age?: boolean;
  child?: boolean;
}

/** A person from the front in flat shapes, with the lamp of the story on one side. */
const portrait = ({
  background,
  scene = '',
  skin,
  shade,
  hair,
  back = '',
  front,
  coat,
  coatShade,
  ...more
}: Look) =>
  picture(
    1000,
    1250,
    down('wall', ...background),
    `<rect width="1000" height="1250" fill="url(#wall)"/>${scene}
<g ${more.child ? 'transform="translate(60 150) scale(.88)"' : ''}>
<g fill="${hair}">${back}</g>
<path d="M120 1400 C130 1060 250 968 400 930 L600 930 C750 968 870 1060 880 1400 Z" fill="${coat}"/>
<path d="M120 1400 C130 1060 250 968 400 930 L500 930 L470 1400 Z" fill="${coatShade}"/>
<path d="M418 770 L582 770 L592 940 Q500 1010 408 940 Z" fill="${shade}"/>
<path d="M322 560 C322 400 400 322 500 322 C600 322 678 400 678 560 C678 700 610 842 500 842 C390 842 322 700 322 560 Z" fill="${skin}"/>
<path d="M322 560 C322 400 400 322 500 322 C450 400 440 470 446 560 C450 690 460 780 500 842 C390 842 322 700 322 560 Z" fill="${shade}" opacity=".62"/>
<ellipse cx="318" cy="590" rx="24" ry="46" fill="${shade}"/><ellipse cx="682" cy="590" rx="24" ry="46" fill="${skin}"/>
<path d="M388 560 q36 -20 72 0 M540 560 q36 -20 72 0" stroke="#2a2320" stroke-width="9" fill="none" stroke-linecap="round"/>
<circle cx="425" cy="570" r="12" fill="#231c1a"/><circle cx="577" cy="570" r="12" fill="#231c1a"/>
<path d="M376 520 q44 -26 88 -6 M536 514 q44 -20 88 6" stroke="${more.brow ?? hair}" stroke-width="13" fill="none" stroke-linecap="round"/>
<path d="M506 580 C520 630 532 656 516 668 C508 674 494 674 486 668" stroke="${shade}" stroke-width="10" fill="none" stroke-linecap="round"/>
<path d="M452 738 Q500 ${more.child ? 772 : 750} 548 736" stroke="#7c3f34" stroke-width="10" fill="none" stroke-linecap="round"/>
${more.age ? `<path d="M396 620 q26 14 56 6 M548 626 q30 8 56 -6 M440 690 q-14 24 -10 50 M560 690 q14 24 10 50 M430 452 q70 -16 140 0" stroke="${shade}" stroke-width="6" fill="none" stroke-linecap="round"/>` : ''}
<g fill="${hair}">${front}</g>${more.extra ?? ''}</g>
<circle cx="980" cy="430" r="620" fill="url(#glow)" opacity=".34"/>`,
  );

const window = `<rect x="640" y="130" width="280" height="430" rx="10" fill="#14273b"/><circle cx="800" cy="300" r="120" fill="url(#glow)"/><path d="M780 130 L780 560 M640 345 L920 345" stroke="#3a2a20" stroke-width="18"/><rect x="640" y="130" width="280" height="430" rx="10" fill="none" stroke="#3a2a20" stroke-width="26"/>`;

export const tessa = portrait({
  background: ['#1a3044', '#35566a', '#6d8086'],
  scene: `${stars(1000, 500, 60, 7)}<g opacity=".8">${lighthouse(180, 250, 0.72)}</g>`,
  skin: '#eec3a0',
  shade: '#b98468',
  hair: '#ecebe4',
  brow: '#b9b4a8',
  child: true,
  front:
    '<path d="M306 600 C280 420 330 270 510 262 C680 262 724 420 694 604 L668 560 C672 500 654 450 624 424 L600 470 L566 412 L520 468 L478 408 L436 470 L402 420 C360 458 338 510 334 570 Z"/><path d="M396 284 L360 236 L440 268 L470 214 L520 262 L580 222 L600 284 Z"/>',
  coat: '#2f6373',
  coatShade: '#1e4350',
  extra:
    '<path d="M400 930 L500 1040 L600 930 L640 960 L500 1130 L360 960 Z" fill="#d8b27a"/><circle cx="500" cy="1190" r="17" fill="#c99b52"/>',
});

export const pim = portrait({
  background: ['#2b3b49', '#566a70', '#9a8a70'],
  skin: '#eab48c',
  shade: '#b3785a',
  hair: '#6a4128',
  child: true,
  front:
    '<path d="M300 560 C270 380 350 250 520 256 C690 262 730 400 700 560 C690 500 670 460 640 440 C560 470 440 440 400 400 C380 450 340 480 326 560 Z"/><path d="M420 272 C400 220 440 190 480 216 C500 170 570 180 566 230 C620 210 640 260 610 290 Z"/>',
  coat: '#8a4334',
  coatShade: '#5f2c24',
  extra:
    '<g fill="#a5633f" opacity=".7"><circle cx="396" cy="650" r="6"/><circle cx="420" cy="664" r="6"/><circle cx="444" cy="650" r="6"/><circle cx="560" cy="650" r="6"/><circle cx="586" cy="664" r="6"/><circle cx="610" cy="650" r="6"/></g><path d="M340 960 L660 960 L640 1020 L360 1020 Z" fill="#6d352a"/>',
});

export const odile = portrait({
  background: ['#2a2220', '#4a3a30', '#6e5640'],
  scene: window,
  skin: '#dcae8c',
  shade: '#9d6f56',
  hair: '#b9bcc0',
  age: true,
  back: '<ellipse cx="500" cy="262" rx="104" ry="86"/>',
  front:
    '<path d="M312 570 C296 390 380 290 500 290 C620 290 704 390 688 570 C672 470 620 410 502 372 C380 410 328 470 312 570 Z"/>',
  coat: '#1f2c44',
  coatShade: '#141d30',
  extra:
    '<path d="M398 930 L500 1030 L602 930 L650 958 L530 1130 L470 1130 L350 958 Z" fill="#e4d9c2"/><g fill="#d0a24c"><circle cx="560" cy="1160" r="15"/><circle cx="560" cy="1226" r="15"/></g>',
});

export const marten = portrait({
  background: ['#2c2620', '#59452f', '#8a6a44'],
  scene:
    '<path d="M0 240 L1000 120 M0 420 L1000 330 M120 0 L170 900 M850 0 L820 900" stroke="#1d1712" stroke-width="26" opacity=".6"/>',
  skin: '#d79f78',
  shade: '#935f45',
  hair: '#3c2a20',
  front:
    '<path d="M308 580 C290 380 370 276 506 276 C640 276 712 390 690 580 C676 480 650 430 600 404 C540 420 430 420 390 408 C350 440 326 500 308 580 Z"/><path d="M330 640 C340 800 400 900 500 900 C600 900 660 800 670 640 C640 700 600 700 560 700 C530 690 470 690 440 700 C400 700 360 700 330 640 Z"/>',
  coat: '#5b6b4c',
  coatShade: '#3a4632',
  extra:
    '<path d="M452 752 Q500 772 548 750" stroke="#c98a72" stroke-width="12" fill="none" stroke-linecap="round"/><path d="M330 962 L390 1400 M670 962 L610 1400" stroke="#2e2a22" stroke-width="42"/>',
});

export const corvin = portrait({
  background: ['#1c2733', '#3e4b52', '#8d6f4c'],
  scene:
    '<path d="M60 0 L60 260 M880 0 L880 190" stroke="#171310" stroke-width="8"/><circle cx="60" cy="320" r="170" fill="url(#glow)"/><rect x="26" y="260" width="68" height="110" rx="10" fill="#ffe2a0" stroke="#171310" stroke-width="10"/><circle cx="880" cy="250" r="190" fill="url(#glow)"/><rect x="842" y="190" width="76" height="124" rx="10" fill="#ffe2a0" stroke="#171310" stroke-width="10"/>',
  skin: '#a9704c',
  shade: '#6d422c',
  hair: '#1d1817',
  front:
    '<path d="M250 430 C330 400 670 400 750 430 C700 460 300 460 250 430 Z" fill="#3a1f1c"/><path d="M330 424 C330 260 400 214 500 214 C600 214 670 260 670 424 C600 404 400 404 330 424 Z" fill="#592c28"/><path d="M330 404 C420 384 580 384 670 404 L670 424 C580 402 420 402 330 424 Z" fill="#c99b52"/><path d="M430 714 C456 690 486 694 500 706 C514 694 544 690 570 714 C590 730 616 724 626 708 C616 754 560 756 500 730 C440 756 384 754 374 708 C384 724 410 730 430 714 Z"/>',
  coat: '#6b4a2b',
  coatShade: '#452f1c',
  extra: '<path d="M390 930 Q500 1010 610 930 L640 1000 Q500 1090 360 1000 Z" fill="#3f7c78"/>',
});

export const isolde = portrait({
  background: ['#23343d', '#4d6a70', '#a99a80'],
  scene:
    '<rect x="70" y="60" width="860" height="1130" fill="none" stroke="#3b2a1e" stroke-width="54"/><rect x="104" y="94" width="792" height="1062" fill="none" stroke="#c79d57" stroke-width="10"/>',
  skin: '#efc7a6',
  shade: '#bd8b6c',
  hair: '#cfae7a',
  brow: '#9b7a4c',
  back: '<path d="M280 560 C250 360 370 270 500 270 C630 270 750 360 720 560 C730 760 790 900 770 1040 C700 1080 300 1080 230 1040 C210 900 270 760 280 560 Z"/>',
  front:
    '<path d="M306 600 C290 400 380 296 500 296 C620 296 710 400 694 600 C680 500 640 430 560 384 C500 460 360 480 306 600 Z"/>',
  coat: '#7d9a94',
  coatShade: '#557069',
  extra:
    '<circle cx="500" cy="980" r="20" fill="#f1ead8"/><path d="M414 930 Q500 990 586 930" stroke="#f1ead8" stroke-width="7" fill="none"/>',
});

const boat = (x: number, y: number, size: number) =>
  `<g transform="translate(${x} ${y}) scale(${size})"><path d="M-120 0 C-80 56 80 56 128 -6 L104 -4 L-104 -2 Z" fill="#1a1411"/><path d="M-104 -2 L104 -4 L96 8 L-94 10 Z" fill="#6b4a30"/><path d="M-22 0 C-22 -44 -14 -62 0 -62 C16 -62 22 -44 22 0 Z" fill="#26313d"/><circle cx="0" cy="-76" r="15" fill="#b98a6c"/><path d="M-60 -30 L58 34" stroke="#8a6a4a" stroke-width="7"/></g>`;

/** The boats of the Lamp Watch on one rope. */
export const fourBoats = picture(
  1500,
  1000,
  night + sea,
  `<rect width="1500" height="560" fill="url(#sky)"/>${stars(1500, 380, 120, 29)}
<ellipse cx="1160" cy="530" rx="700" ry="80" fill="#d9a56b" opacity=".3" filter="url(#soft)"/>
<rect y="530" width="1500" height="470" fill="url(#sea)"/>${waves(1500, 535, 1000, 19)}
${lighthouse(1170, 292, 0.72)}
<path d="M980 640 Q880 690 790 700 M700 716 Q600 760 480 770 M700 716 Q640 820 560 880" stroke="#c2a77e" stroke-width="5" fill="none"/>
${boat(1000, 640, 0.72)}${boat(745, 705, 0.95)}${boat(420, 768, 1.15)}${boat(560, 900, 1.35)}
<circle cx="1000" cy="575" r="60" fill="url(#glow)" opacity=".8"/>`,
);

const seat = (x: number, color: string, hair: string, size: number) =>
  `<g transform="translate(${x} 640) scale(${size})"><path d="M-105 60 C-104 -90 -58 -128 0 -128 C58 -128 104 -90 105 60 Z" fill="${color}"/><circle cx="0" cy="-196" r="62" fill="#c99373"/><path d="M-66 -190 C-74 -262 -36 -284 0 -284 C40 -284 74 -262 66 -190 C50 -230 -40 -236 -66 -190 Z" fill="${hair}"/></g>`;

/** The supper of the Venns. */
export const supper = picture(
  1500,
  1000,
  down('wall', '#1c1612', '#3d2c20', '#2a1e17'),
  `<rect width="1500" height="1000" fill="url(#wall)"/>
<rect x="1060" y="110" width="270" height="300" fill="#12263a" stroke="#1a120d" stroke-width="26"/><circle cx="1210" cy="220" r="60" fill="url(#glow)"/><path d="M1195 110 L1195 410" stroke="#1a120d" stroke-width="14"/>
<path d="M750 0 L750 190" stroke="#120d0a" stroke-width="8"/><circle cx="750" cy="270" r="430" fill="url(#glow)" opacity=".75"/><path d="M700 210 L800 210 L826 300 L674 300 Z" fill="#ffe7b0" stroke="#120d0a" stroke-width="10"/>
${seat(330, '#1f2c44', '#b9bcc0', 1.05)}${seat(620, '#2f6373', '#ecebe4', 0.86)}${seat(880, '#8a4334', '#6a4128', 0.78)}${seat(1180, '#5b6b4c', '#3c2a20', 1.14)}
<path d="M90 690 L1410 690 L1500 860 L0 860 Z" fill="#7a5433"/><path d="M0 860 L1500 860 L1500 1000 L0 1000 Z" fill="#3a2617"/>
<ellipse cx="750" cy="760" rx="170" ry="44" fill="#d8cfbd"/><ellipse cx="750" cy="752" rx="140" ry="32" fill="#4b4637"/><path d="M660 750 q40 -30 90 -10 t100 -4 M680 762 q60 -20 140 0" stroke="#1c1812" stroke-width="15" fill="none" stroke-linecap="round"/>
${[300, 540, 960, 1200].map((x) => `<ellipse cx="${x}" cy="780" rx="88" ry="24" fill="#cfc5b2"/><ellipse cx="${x}" cy="776" rx="62" ry="15" fill="#e6decf"/>`).join('')}`,
);

/** A face behind sailcloth and one glove of fishskin. */
export const keeper = picture(
  1000,
  1250,
  down('wall', '#0d131d', '#1c2835', '#332c27'),
  `<rect width="1000" height="1250" fill="url(#wall)"/>
<path d="M640 0 L640 640 M760 0 L760 640 M880 0 L880 640 M600 210 L1000 210 M600 430 L1000 430" stroke="#0b0f16" stroke-width="16"/><circle cx="800" cy="330" r="420" fill="url(#glow)"/>
<path d="M130 1300 C150 960 250 830 380 780 L620 780 C750 830 850 960 870 1300 Z" fill="#2b3138"/><path d="M130 1300 C150 960 250 830 380 780 L500 780 L470 1300 Z" fill="#1a1f26"/>
<path d="M270 860 C230 480 330 220 500 220 C670 220 770 480 730 860 C650 930 350 930 270 860 Z" fill="#232a32"/>
<path d="M340 560 C340 410 410 330 500 330 C600 330 660 410 660 560 C660 710 600 820 500 830 C400 820 340 710 340 560 Z" fill="#c9bda2"/><path d="M340 560 C340 410 410 330 500 330 C470 470 470 690 500 830 C400 820 340 710 340 560 Z" fill="#8f8570"/>
<path d="M390 550 q40 -24 82 0 q-40 22 -82 0 Z M530 550 q40 -24 82 0 q-40 22 -82 0 Z" fill="#0c0f14"/>
<path d="M500 336 L500 822 M352 640 Q500 690 648 640 M364 470 Q500 430 636 470" stroke="#6d6452" stroke-width="5" stroke-dasharray="16 12" fill="none"/>
<path d="M560 1130 C560 1040 590 960 620 950 C640 946 646 966 644 990 L650 900 C654 874 684 874 686 900 L690 880 C696 856 724 860 724 886 L728 900 C738 880 762 890 760 916 L756 1010 C752 1080 730 1130 720 1200 L590 1200 Z" fill="#6f9490"/>
<path d="M600 1060 q18 -16 36 0 M640 1060 q18 -16 36 0 M680 1060 q18 -16 36 0 M620 1100 q18 -16 36 0 M660 1100 q18 -16 36 0 M600 1140 q18 -16 36 0 M640 1140 q18 -16 36 0 M680 1140 q18 -16 36 0" stroke="#aecbc4" stroke-width="5" fill="none"/>`,
);

/** The payment for the crate: salt, cut so finely that light comes through it pink. */
export const saltLantern = picture(
  1000,
  1250,
  down('dusk', '#141f30', '#31475a', '#6f6a66') +
    '<linearGradient id="salt" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffe9e2"/><stop offset=".5" stop-color="#f3a79a"/><stop offset="1" stop-color="#b96a68"/></linearGradient>',
  `<rect width="1000" height="1250" fill="url(#dusk)"/>${stars(1000, 480, 70, 37)}
<path d="M0 980 L1000 930 L1000 1250 L0 1250 Z" fill="#2a3642"/>${stones(1000, 1000, 1250, 45)}
<ellipse cx="500" cy="1010" rx="300" ry="42" fill="#f3a79a" opacity=".5" filter="url(#mist)"/>
<circle cx="500" cy="700" r="500" fill="url(#glow)" opacity=".55"/>
<path d="M420 400 C420 270 580 270 580 400" stroke="#3a3f47" stroke-width="16" fill="none"/>
<path d="M390 470 L500 390 L610 470 Z" fill="#e9b3a8"/><path d="M360 470 L640 470 L690 940 L310 940 Z" fill="url(#salt)"/><path d="M290 940 L710 940 L730 1006 L270 1006 Z" fill="#d99a90"/>
<circle cx="500" cy="720" r="210" fill="#fff3dc" opacity=".55" filter="url(#soft)"/>
${Array.from({ length: 5 }, (_, row) =>
  Array.from({ length: 5 }, (_, column) => {
    const y = 540 + row * 80;
    const x = 500 + (column - 2) * (52 + row * 5);
    return `<path d="M${x} ${y - 26} L${x + 18} ${y} L${x} ${y + 26} L${x - 18} ${y} Z" fill="#fff7e6" stroke="#b56a63" stroke-width="4"/>`;
  }).join(''),
).join('')}`,
);
