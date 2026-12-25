// Draw the website's woodland experts with node website/characters.cjs.
const { mkdirSync, writeFileSync } = require("node:fs");
const path = require("node:path");
const output = path.join(__dirname, "site/assets/crew");
mkdirSync(output, { recursive: true });

const colors = {
  "#": "#29172d",
  w: "#fff0cd",
  c: "#f4c584",
  y: "#ffbd59",
  o: "#f47b32",
  r: "#b44428",
  a: "#683433",
  b: "#9c5034",
  t: "#ce7542",
  h: "#ee9c57",
  p: "#ff9281",
  d: "#d9414a",
  f: "#ff6757",
  m: "#912648",
  l: "#a9def8",
  u: "#5c99df",
  n: "#3e558d",
  i: "#a2efd5",
  g: "#55b5aa",
  k: "#316379",
  v: "#c0a7dc",
  s: "#8a77ad",
  e: "#fae6ef",
};

// Each dot leaves one transparent pixel. The characters share a baseline.
const sprites = {
  // Project manager, a great horned owl in a sky-blue neckerchief.
  captain: [
    "....##...................##",
    "....#h##.....#####.....##h#",
    "....#hhh#####hhhhh#####hhh#",
    "....#thhhhhhyyyyyyyhhhhhht#",
    "....#bthhhhyhyhhhyhyhhhhtb#",
    "....#btccchhththththhccctb#",
    "....#tcwwwcchthththccwwwct#",
    "...#btwwwwwwcththtcwwwwwwtb#",
    "...#bwww###wwctttcww###wwwb#",
    "...#bww#w###wwcycww#w###wwb#",
    "...#bww#####wwcycww#####wwb#",
    "...#bcw#####wcoyocw#####wcb#",
    "...#bcpw###wwcyoycww###wpcb#",
    "....#bcppwwwccbrbccwwwppcb#",
    ".....#bbcccccbbbbbcccccbb#",
    ".....##abbbbbbaaabbbbbba##",
    ".....#lnn###aaaaaaa###nnl#",
    "....#buulllluuuuuuulllluub#",
    "....#bt#nnuuullllluuunn#tb#",
    "...#atth#wc##nnnnn##cw#htta#",
    "...#abtt#wwwwcccccwwww#ttba#",
    "...#aabh#wwctwwwwwtcww#hbaa#",
    "....#aba#wwwwctctcwwww#aba#",
    ".....##accwwwwwwwwwwwcca##",
    "......##ayyyaaaaaaayyya##",
    ".......#yoyoy#...#yoyoy#",
    "........#####.....#####",
  ],
  // Product designer, a fox in a berry-red beret.
  muse: [
    "...............##",
    "..............#d#",
    "....##.....###dd##...##",
    "....#r##.##pfffffd###r#",
    "....#or##ppffdddddf#ro#",
    "....#ow#ffddddddmmm#wo#",
    "....#ow#dddmmmmmrrr#wo#",
    "....#owo#mmrrrooooowro#",
    "....#roo###oooooooooor#",
    "....#ooyyyyyooyyyyoooo#",
    "...#ooyyyyyyyyyyoooooor#",
    "...#ooyyccoyyyoooccooor#",
    "..#roooo###ooooo###oooor#",
    "..#roooo#w#ooooo#w#oooor#",
    ".#wwoooo###oyyyo###ooooww#",
    "..#wwppooowwwwwwwooppwww#",
    ".#cwwwwwwwww###wwwwwwwwwc#",
    "..##cwwwwwwww#wwwwwwwwc##..##",
    "....##ccwwwwwwwwwwwcc##...#w#",
    "......#rocccccccccco#....#ww#",
    ".....#rooowwwwwwwwoor#..#www#",
    ".....#royoowwwwwwooyor##cwcwc#",
    "....#rroooowwwwwwoooor#oocooo#",
    "....#oro##oowwwwoo##or#ooooor#",
    "....#rooaa#owwwwo#aao#yooyor#",
    ".....#roaa#owcwwo#aao#oooor#",
    "......#aaa#ccccc#aaa#rrrr#",
    ".......###.#####.########",
  ],
  // Frontend developer, a brown bear with a terminal.
  pixel: [
    ".....####.............####",
    "....#hhhh#..#######..#hhhh#",
    "...#htttth##hhhhhhh##htttth#",
    "...#tbaabthhhhhhhhhhhtbaabt#",
    "...#tbabthhhhhhhhhhhhhtbabt#",
    "...#tbbthhyyyyhhhhhhhhhtbbt#",
    "....#bthhhhhhhhhhhhhhhttbb#",
    "....#tthhhhhhhhhhhhhhhhttt#",
    "...#tthhhbbhhhhhhhhhbbhhttb#",
    "...#tthhhhhhhhhhhhhhhhhhttb#",
    "...#tthhh###hhhhhhh###hhttb#",
    "...#tthhh#w#hhccchh#w#hhttb#",
    "...#bthhh###hcwwwch###hhttb#",
    "...#btthpphhww###wwhhpphttb#",
    "....#btthhhcwww#wwwchhhttb#",
    ".....#bbtttcwwawawwctttbb#",
    ".....#thbbbtccwwwcctbbbht#",
    "....#th#################ht#",
    "...#bth#iiiiiiiiiiiiiii#htb#",
    "...#btt#igggggggggggggk#ttb#",
    "...#abb#iggggwggggggggk#bba#",
    "....#aa#igggggwgggggggk#aa#",
    "....#tt#iggggwggwwwgggk#tt#",
    "...#tht#igggggggggggggk#tht#",
    "...#ab###################ba#",
    "....###kkkkkiiiiiiikkkkk###",
    "......###################",
  ],
  // Tester, a snowshoe hare inspecting a detail.
  scout: [
    ".......###.......###",
    "......#www#.....#www#",
    "......#wpww#...#wwpw#",
    "......#wppw#...#wppw#",
    "......#wppw#...#wppw#",
    "......#wppw#...#wppw#",
    "......#wppw#...#wppw#",
    "......#eppw#####wppv#",
    "......#epwwwwwwwwwpv#",
    "......#wwwwwwwwwwwwv#",
    ".....#wwwwwwwwwwwwwwv#",
    "....#wwwwwwwwwww######",
    "....#wwwwwwwwww#yyyyyy#",
    "...#wwwwwwwwww#ywllllly#",
    "...#www###www#ywlew##elly#",
    "...#www#w#www#ylew####ely#",
    "...#www###www#ylew#w##ely#",
    "...#wppwwwppw#ylew####ely#",
    "...#ewwwwwwaw#yullw##lluy#",
    "....#vewwwwwww#youuuuuoy##",
    ".....##vewwwwww#yyyyyy#or#",
    ".......##vvvvvsv######wyor#",
    "......#wwssvvsswve#wwww#yo#",
    ".....#wwvwwwwwwvww#weev#yor#",
    ".....#ewvewwwwwevwwvv##.#or#",
    ".....#vevwewwwwevwwv#....##",
    "......#vvwewwweevvv#",
    ".....#wwwveeeeevwwwv#",
    ".....#eeevvvvvvveeev#",
    "......##############",
  ],
};

function render(rows) {
  const size = 31;
  const paths = {};
  for (const [index, row] of rows.entries()) {
    const y = size - rows.length + index;
    if (y < 0 || row.length > size) throw new Error("Out of bounds: " + row);
    for (const run of row.matchAll(/(.)\1*/g)) {
      const key = run[1];
      if (key === ".") continue;
      if (!colors[key]) throw new Error("Unknown color: " + key);
      const x = run.index;
      paths[key] ??= "";
      paths[key] += `M${x} ${y}h${run[0].length}v1H${x}z`;
    }
  }
  const layers = Object.entries(paths).map(
    ([key, d]) => `  <path fill="${colors[key]}" d="${d}"/>`,
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges">
${layers.join("\n")}
</svg>
`;
}

for (const [name, rows] of Object.entries(sprites)) {
  writeFileSync(path.join(output, name + ".svg"), render(rows));
}
