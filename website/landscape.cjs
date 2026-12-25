// Render with sharp. Deterministic layered alpine landscape.
const sharp = require("sharp");
let seed = 9712;
const rand = () =>
  (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
let art =
  '<svg width="3200" height="1900" viewBox="0 0 1600 950" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="#a7dbf7"/><stop offset=".36" stop-color="#f4f9f1"/><stop offset=".55" stop-color="#ffdfa0"/><stop offset="1" stop-color="#ffad68"/></linearGradient></defs><rect width="1600" height="950" fill="url(#sky)"/>';
const path = (d, c, o = 1) =>
  (art += '<path d="' + d + '" fill="' + c + '" opacity="' + o + '"/>');
const poly = (pts, c, o) =>
  path(
    "M" +
      pts.map(([x, y]) => x.toFixed(1) + " " + y.toFixed(1)).join("L") +
      "Z",
    c,
    o,
  );
function edge(a, b, r) {
  if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 4 || r < 0.6) return [a];
  let m = [
    (a[0] + b[0]) / 2 + r * (rand() - 0.5),
    (a[1] + b[1]) / 2 + r * (rand() - 0.5),
  ];
  return [...edge(a, m, r * 0.59), ...edge(m, b, r * 0.59)];
}
function ridge(pts, c, r = 14) {
  let outline = pts.flatMap((p, i) => (i ? edge(pts[i - 1], p, r) : []));
  poly([...outline, pts.at(-1), [1600, 980], [0, 980]], c);
}
for (let i = 0; i < 21; i++) {
  let x = rand() * 1900 - 150,
    y = 75 + rand() * 190,
    w = 160 + rand() * 190;
  if (x > 140 && x < 1230) continue;
  path(
    "M" +
      x +
      " " +
      y +
      "q" +
      w * 0.17 +
      " -4 " +
      w * 0.28 +
      " -4 q" +
      w * 0.1 +
      " -22 " +
      w * 0.18 +
      " -11 q" +
      w * 0.13 +
      " -34 " +
      w * 0.26 +
      " 5 l" +
      w * 0.31 +
      " 8z",
    "#fffdf0",
    0.68,
  );
}
for (const [x, y, s] of [
  [364, 353, 0.78],
  [399, 339, 0.54],
  [425, 355, 0.36],
  [1110, 368, 0.58],
  [1133, 359, 0.43],
])
  art +=
    '<path transform="translate(' +
    x +
    " " +
    y +
    ")scale(" +
    s +
    ')" d="M-17 -6 Q-4 -6 0 0 Q7 -10 19 -10 Q7 -6 0 5 Q-6 -2 -17 -6" fill="#315560"/>';
art += '<g transform="translate(0 120) scale(1 .88)">';
ridge(
  [
    [0, 300],
    [140, 363],
    [286, 319],
    [379, 390],
    [450, 349],
    [620, 459],
    [800, 460],
    [1030, 433],
    [1200, 321],
    [1290, 386],
    [1490, 305],
    [1600, 370],
  ],
  "#aac8c7",
  22,
);
ridge(
  [
    [0, 350],
    [156, 258],
    [350, 422],
    [411, 405],
    [525, 451],
    [706, 494],
    [1010, 489],
    [1120, 408],
    [1188, 421],
    [1375, 306],
    [1413, 334],
    [1492, 254],
    [1600, 345],
  ],
  "#769fa9",
  17,
);
for (let [x, y, dir] of [
  [156, 258, 1],
  [1492, 254, -1],
  [1375, 306, -1],
]) {
  art += '<g transform="translate(' + x + " " + y + ") scale(" + dir + ' 1)">';
  poly(
    [
      [0, -4],
      [19, 18],
      [35, 23],
      [58, 48],
      [114, 99],
      [45, 63],
      [58, 79],
      [13, 42],
      [27, 65],
      [-7, 28],
      [-32, 50],
      [-20, 24],
      [-62, 44],
    ],
    "#fff6dc",
  );
  poly(
    [
      [0, 0],
      [23, 33],
      [9, 23],
      [20, 48],
      [-5, 23],
      [-36, 46],
    ],
    "#b9d5d7",
  );
  poly(
    [
      [0, 0],
      [-13, 33],
      [-9, 29],
      [-26, 70],
      [-87, 118],
      [-46, 97],
      [-139, 192],
      [-180, 141],
      [-86, 60],
    ],
    "#5d8798",
  );
  art += "</g>";
}
function tree(x, y, h, c) {
  let pts = [[x, y - h]],
    w = h * (0.115 + 0.1 * rand());
  let n = Math.ceil(7 + h / 28);
  for (let dir of [1, -1]) {
    let side = [];
    for (let i = 1; i <= n; i++) {
      let f = i / n,
        t = y - h + h * f * 0.94,
        b = w * (0.07 + f * 0.95) * dir * (0.7 + rand() * 0.46);
      side.push(
        [x + b * 0.35, t - h * 0.06],
        [x + b * 0.88, t - h * 0.019],
        [x + b, t],
        [x + b * 0.72, t - h * 0.007],
        [x + b * 0.82, t + h * 0.012],
        [x + b * 0.23, t - h * 0.015],
      );
    }
    pts.push(...(dir === 1 ? side : side.reverse()));
    if (dir === 1) pts.push([x + w * 0.05, y], [x - w * 0.05, y]);
  }
  poly(pts, c);
}
for (let [base, drop, height, c] of [
  [382, 144, 19, "#578b92"],
  [442, 158, 42, "#39787b"],
  [498, 221, 75, "#226065"],
  [554, 298, 122, "#134c50"],
  [684, 296, 185, "#0c383c"],
]) {
  let pts = [];
  for (let x = -10; x <= 1610; x += 5) {
    let y =
      base +
      drop * Math.sin((Math.PI * x) / 1600) +
      30 * Math.sin(x / 84 + base) +
      7 * Math.sin(x / 24);
    pts.push([x, y]);
    if (x < 435 || x > 1165) tree(x, y + 7, height * (0.35 + rand() * 0.82), c);
  }
  poly([...pts, [1610, 990], [-10, 990]], c);
}
for (let [x, y, h] of [
  [-9, 781, 513],
  [77, 790, 412],
  [180, 802, 315],
  [1557, 834, 495],
  [1422, 810, 322],
  [1500, 840, 369],
  [250, 856, 251],
])
  tree(x, y, h, "#0c383c");
art += "</g></svg>";
const noise = Buffer.alloc(3200 * 1900 * 4);
for (let i = 0; i < noise.length; i += 4) {
  noise[i] = noise[i + 1] = noise[i + 2] = rand() * 255;
  noise[i + 3] = 10;
}
const mobile = art
  .replace(
    '<rect width="1600" height="950" fill="url(#sky)"/>',
    '<rect width="1600" height="950" fill="#0c383c"/><rect width="1600" height="730" fill="url(#sky)"/><g transform="translate(0 303) scale(1 .46)">',
  )
  .replace(/<path transform="translate\([^"]*scale[^>]*\/>/g, "")
  .replace("</svg>", "</g></svg>");
sharp(Buffer.from(mobile))
  .resize(1400)
  .webp({ quality: 86 })
  .toFile("website/site/assets/summit-phone.webp");
sharp(Buffer.from(art))
  .composite([
    { input: noise, raw: { width: 3200, height: 1900, channels: 4 } },
  ])
  .webp({ quality: 82 })
  .toFile("website/site/assets/summit.webp");
