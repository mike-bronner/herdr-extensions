export const ANTHROPIC_LOGO = "mods/usage/anthropic.svg";
export const OPENAI_LOGO = "mods/usage/openai.svg";
export const OPENCODE_LOGO = "mods/usage/opencode.svg";
export const CURSOR_LOGO = "mods/usage/cursor.svg";
export const COPILOT_LOGO = "mods/usage/copilot.svg";
export const GROK_LOGO = "mods/usage/grok.svg";
export const KIRO_LOGO = "mods/usage/kiro.svg";
export const KIMI_LOGO = "mods/usage/kimi.svg";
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

export function gridOf(mood) {
  return claudeMood(known(mood));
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

const SHEET = Object.fromEntries(MOODS.map((mood) => {
  const grid = gridOf(mood);
  return [mood, { cols: grid[0].length, rows: grid.length, rects: rectsOf(grid) }];
}));

export const sprite = (mood) => SHEET[known(mood)];

export function moodOf(lv) {
  return { low: "calm", medium: "squint", high: "sweat", critical: "panic", idle: "sleep", error: "ko" }[lv] ?? "calm";
}
