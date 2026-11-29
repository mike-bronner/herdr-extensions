export const CLAUDE_ORANGE = "#D97757";
export const CODEX_LOGO = "icons/codex.svg";
export const MOODS = ["calm", "squint", "sweat", "panic", "sleep", "ko"];

const CLAUDE = [
  "..############..",
  "..############..",
  "..##.######.##..",
  "..##.######.##..",
  "################",
  "################",
  "..############..",
  "..############..",
  "...#.#....#.#...",
  "...#.#....#.#...",
];

const FACES = {
  calm: [".......", ".#...#.", ".......", ".#...#.", "..###.."],
  squint: [".......", "##...##", ".......", "..###..", "......."],
  sweat: ["......w", ".#...#w", ".......", "..###..", "......."],
  panic: [".#...#.", ".#...#.", ".......", "..###..", "..#.#.."],
  sleep: [".......", "##...##", ".......", "...#...", "......."],
  ko: ["#.#.#.#", ".#...#.", "#.#.#.#", ".......", "..###.."],
};

function edit(grid, changes) {
  const g = grid.map((line) => [...line]);
  for (const [r, c, ch] of changes) g[r][c] = ch;
  return g.map((line) => line.join(""));
}

function claudeMood(mood) {
  const squint = [[2, 4, "#"], [2, 11, "#"]];
  if (mood === "squint") return edit(CLAUDE, squint);
  if (mood === "sweat") return edit(CLAUDE, [...squint, [0, 15, "w"], [1, 15, "w"], [1, 14, "w"]]);
  if (mood === "panic") {
    const arms = [0, 1, 14, 15].flatMap((c) => [[4, c, "."], [5, c, "."], [1, c, "#"], [2, c, "#"], [3, c, "#"]]);
    return edit(CLAUDE, [...arms, [1, 4, "."], [1, 11, "."]]);
  }
  if (mood === "sleep") {
    const shut = [3, 4, 5, 10, 11, 12].map((c) => [3, c, "."]);
    return edit(CLAUDE, [[2, 4, "#"], [2, 11, "#"], ...shut, [0, 14, "z"], [0, 15, "z"], [1, 15, "z"], [2, 14, "z"], [2, 15, "z"]]);
  }
  if (mood === "ko") {
    const x = [[1, 3], [1, 5], [2, 4], [3, 3], [3, 5], [1, 10], [1, 12], [2, 11], [3, 10], [3, 12]].map(([r, c]) => [r, c, "."]);
    const arms = [0, 1, 14, 15].flatMap((c) => [[4, c, "."], [5, c, "."], [6, c, "#"], [7, c, "#"]]);
    return edit(CLAUDE, [[3, 4, "#"], [3, 11, "#"], ...x, ...arms]);
  }
  return CLAUDE;
}

const known = (mood) => (MOODS.includes(mood) ? mood : "calm");

export function gridOf(kind, mood) {
  return kind === "face" ? FACES[known(mood)] : claudeMood(known(mood));
}

export function rectsOf(grid) {
  const rects = [];
  let open = [];
  grid.forEach((line, r) => {
    const next = [];
    let c = 0;
    while (c < line.length) {
      let end = c + 1;
      while (end < line.length && line[end] === line[c]) end++;
      if (line[c] !== ".") {
        const w = end - c;
        const above = open.find((o) => o.c === c && o.w === w && o.ch === line[c]);
        if (above) {
          above.h++;
          next.push(above);
        } else {
          const rect = { r, c, w, h: 1, ch: line[c] };
          rects.push(rect);
          next.push(rect);
        }
      }
      c = end;
    }
    open = next;
  });
  return rects;
}

const SHEET = Object.fromEntries(["claude", "face"].flatMap((kind) => MOODS.map((mood) => {
  const grid = gridOf(kind, mood);
  return [`${kind}:${mood}`, { cols: grid[0].length, rows: grid.length, rects: rectsOf(grid) }];
})));

export const sprite = (kind, mood) => SHEET[`${kind === "face" ? "face" : "claude"}:${known(mood)}`];

export function moodOf(lv) {
  return { low: "calm", medium: "squint", high: "sweat", critical: "panic", idle: "sleep", error: "ko" }[lv] ?? "calm";
}

export function drainedColumns(percent, cols) {
  const p = Number.isFinite(percent) ? Math.min(Math.max(percent, 0), 100) : 0;
  return Math.round((p / 100) * cols);
}

export function pieces(s, used) {
  const out = [];
  for (const rect of s.rects) {
    if (rect.ch !== "#" || used <= rect.c || used >= rect.c + rect.w) {
      out.push({ ...rect, drained: rect.ch === "#" && used >= rect.c + rect.w });
      continue;
    }
    out.push({ ...rect, w: used - rect.c, drained: true });
    out.push({ ...rect, c: used, w: rect.c + rect.w - used, drained: false });
  }
  return out;
}
