import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_SIDE, FOLDER, KEEP_DAYS, MAX_BYTES, MAX_PIXELS, MAX_RETRY_MS, MAX_SIDE, MAX_REFS, MAX_SVG_BYTES, MAX_WRAPPER_SIDE, RECHECK_MS, RETRY_MS, TIMEOUT_MS, createPreviews, fit, inspect, measure, wrapper } from "../mods/agent-chat/preview.js";

const ROOT = "/app/mods/agent-chat-images";
const pump = async () => { for (let i = 0; i < 30; i += 1) await new Promise((r) => setTimeout(r, 0)); };
const bytes = (...parts) => new Uint8Array(parts.flatMap((part) => (typeof part === "string" ? [...part].map((c) => c.charCodeAt(0)) : part)));
const u32be = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const u16be = (n) => [(n >> 8) & 255, n & 255];
const u16le = (n) => [n & 255, (n >> 8) & 255];
const u24le = (n) => [n & 255, (n >> 8) & 255, (n >> 16) & 255];

export const png = (w, h) => bytes("\x89PNG\r\n\x1a\n", u32be(13), "IHDR", u32be(w), u32be(h), [8, 6, 0, 0, 0]);
const gif = (w, h) => bytes("GIF89a", u16le(w), u16le(h), [0, 0, 0]);
const jpeg = (w, h) => bytes([0xff, 0xd8, 0xff, 0xe0], u16be(16), "JFIF\0", Array(9).fill(0), [0xff, 0xc4], u16be(4), [0, 0], [0xff, 0xc2], u16be(17), [8], u16be(h), u16be(w), Array(12).fill(0));
const vp8 = (w, h) => bytes("RIFF", [0, 0, 0, 0], "WEBP", "VP8 ", [0, 0, 0, 0], [0, 0, 0], [0x9d, 0x01, 0x2a], u16le(w), u16le(h));
const vp8l = (w, h) => {
  const bits = ((w - 1) & 0x3fff) | (((h - 1) & 0x3fff) << 14);
  return bytes("RIFF", [0, 0, 0, 0], "WEBP", "VP8L", [0, 0, 0, 0], [0x2f], [bits & 255, (bits >>> 8) & 255, (bits >>> 16) & 255, (bits >>> 24) & 255]);
};
const vp8x = (w, h) => bytes("RIFF", [0, 0, 0, 0], "WEBP", "VP8X", [0, 0, 0, 0], [0, 0, 0, 0], u24le(w - 1), u24le(h - 1));
const svg = (text) => bytes(text);
const b64 = (b) => Buffer.from(b).toString("base64");

test("inspect reads the declared size of each allowed format", () => {
  assert.deepEqual(inspect(png(640, 480)), { ext: "png", mime: "image/png", width: 640, height: 480 });
  assert.deepEqual(inspect(gif(32, 16)), { ext: "gif", mime: "image/gif", width: 32, height: 16 });
  assert.deepEqual(inspect(jpeg(1920, 1080)), { ext: "jpg", mime: "image/jpeg", width: 1920, height: 1080 });
  assert.deepEqual(inspect(vp8(300, 200)), { ext: "webp", mime: "image/webp", width: 300, height: 200 });
  assert.deepEqual(inspect(vp8l(301, 201)), { ext: "webp", mime: "image/webp", width: 301, height: 201 });
  assert.deepEqual(inspect(vp8x(4000, 3000)), { ext: "webp", mime: "image/webp", width: 4000, height: 3000 });
  assert.deepEqual(inspect(svg('<?xml version="1.0"?>\n<!-- logo -->\n<svg xmlns="http://www.w3.org/2000/svg" width="120" height="40"><rect/></svg>')), { ext: "svg", mime: "image/svg+xml", width: 120, height: 40 });
});

test("inspect turns SVG units, percentages and a missing size into pixels", () => {
  const size = (attrs) => { const found = inspect(svg(`<svg xmlns="http://www.w3.org/2000/svg" ${attrs}/>`)); return found && [found.width, found.height]; };
  assert.deepEqual(size('width="2in" height="1.5in"'), [192, 144]);
  assert.deepEqual(size('width="10mm" height="12pt"'), [38, 16]);
  assert.deepEqual(size('width="100%" height="100%" viewBox="0 0 640 360"'), [640, 360]);
  assert.deepEqual(size('viewBox="0,0,50,25"'), [50, 25]);
  assert.deepEqual(size(""), [100, 100]);
  assert.equal(size('width="3em" height="1em"'), null);
  assert.equal(size('width="wide" height="10"'), null);
});

test("inspect refuses a size bomb, a broken header and an unknown format", () => {
  for (const [name, b] of [
    ["png 60000 square", png(60000, 60000)],
    ["png one side too long", png(MAX_SIDE + 1, 10)],
    ["png too many pixels", png(8000, 8000)],
    ["gif too many pixels", gif(65535, 65535)],
    ["jpeg too long", jpeg(MAX_SIDE + 1, 10)],
    ["webp too many pixels", vp8x(16000, 16000)],
    ["svg 60000 square", svg('<svg xmlns="http://www.w3.org/2000/svg" width="60000" height="60000"/>')],
    ["svg huge viewBox", svg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 90000 90000"/>')],
    ["png zero width", png(0, 10)],
    ["png cut short", png(10, 10).subarray(0, 20)],
    ["jpeg without a frame", bytes([0xff, 0xd8, 0xff, 0xda], u16be(8), Array(20).fill(0))],
    ["webp unknown chunk", bytes("RIFF", [0, 0, 0, 0], "WEBP", "ALPH", Array(20).fill(0))],
    ["tiff", bytes("II*\0", Array(20).fill(0))],
    ["text", bytes("hello world, this is not an image")],
    ["gzip svg", bytes([0x1f, 0x8b, 8, 0], "<svg/>")],
    ["empty", new Uint8Array(0)],
  ]) assert.equal(inspect(b), null, name);
  assert.equal(inspect("not bytes"), null);
});

test("inspect takes images at the size limits", () => {
  assert.ok(inspect(png(MAX_SIDE, Math.floor(MAX_PIXELS / MAX_SIDE))));
  assert.equal(inspect(png(MAX_SIDE, Math.floor(MAX_PIXELS / MAX_SIDE) + 1)), null);
  assert.ok(inspect(svg(`<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>${" ".repeat(MAX_SVG_BYTES - 100)}`)));
  assert.equal(inspect(svg(`<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>${" ".repeat(MAX_SVG_BYTES)}`)), null);
});

test("inspect draws an SVG only when it holds no reference to anything outside itself", () => {
  const head = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="10" height="10">';
  for (const body of [
    '<image href="/Users/me/secret.png"/>',
    '<image xlink:href="file:///Volumes/share/x.png"/>',
    '<image href = \'https://tracker.test/p.png\'/>',
    '<image href=" #a"/>',
    '<image href="data:image/png;base64,AAAA"/>',
    '<use href="other.svg#icon"/>',
    '<rect fill="url(https://tracker.test/g.svg#g)"/>',
    '<rect style="fill: url( \'/etc/x.svg#g\' )"/>',
    "<style>@import 'https://tracker.test/a.css';</style>",
    "<style>rect { fill: u\\72l(/x.svg#g) }</style>",
    "<foreignObject><div/></foreignObject>",
    "<script>fetch('https://tracker.test')</script>",
    "<text>\0</text>",
    '<rect fill="url(#g"/>',
    '<a data-href="https://tracker.test"/>',
  ]) assert.equal(inspect(svg(`${head}${body}</svg>`)), null, body);
  assert.equal(inspect(svg(`<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY e SYSTEM "https://tracker.test/e">]>${head}<text>&e;</text></svg>`)), null);
  assert.equal(inspect(svg(`<?xml-stylesheet href="https://tracker.test/a.css"?>${head}</svg>`)), null);
  assert.ok(inspect(svg(`${head}<defs><linearGradient id="g"/><path id="a" d="M0 0"/></defs><use href="#a"/><use xlink:href="#a"/><rect fill="url(#g)" style="fill:url( '#g' )"/></svg>`)));
});

test("wrapper sizes an SVG to the image and points it at the base64 data", () => {
  assert.equal(wrapper({ mime: "image/png", width: 40, height: 20 }, "QUJD"),
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="40" height="20" viewBox="0 0 40 20">'
    + '<image x="0" y="0" width="40" height="20" href="data:image/png;base64,QUJD" xlink:href="data:image/png;base64,QUJD"/></svg>');
});

function fake(options = {}) {
  const state = { files: {}, now: 1000, links: true, gate: null, ...options };
  const disk = new Map();
  const calls = [];
  const io = {
    root: ROOT,
    exec: async (command, args, opts) => {
      calls.push([command, ...args]);
      assert.deepEqual(opts, { timeout: TIMEOUT_MS });
      if (state.throws) throw new Error("no exec");
      if (command === "stat") {
        if (state.gate) await state.gate;
        const path = args.at(-1);
        const file = state.files[path];
        return file ? { code: 0, stdout: `${file.type}|${file.stamp}\n` } : { code: 1, stdout: "", stderr: "No such file" };
      }
      if (command === "ln") {
        if (!state.links) return { code: 1, stdout: "", stderr: "denied" };
        disk.set(args.at(-1), { link: args.at(-2) });
      }
      return { code: 0, stdout: "" };
    },
    exists: async (path) => disk.has(path),
    read: async (path) => {
      calls.push(["read", path]);
      const file = state.files[path];
      if (!file) throw new Error("missing");
      return file.read ? file.read() : file.bytes;
    },
    write: async (path, contents) => {
      calls.push(["write", path, contents.length]);
      if (state.full) throw new Error("disk full");
      disk.set(path, typeof contents === "string" ? bytes(contents) : contents);
    },
    unlink: async (path) => { calls.push(["unlink", path]); disk.delete(path); },
    mkdir: async (path) => calls.push(["mkdir", path]),
    decode: (data) => new Uint8Array(Buffer.from(data, "base64")),
    hash: (value) => `h${[...(typeof value === "string" ? value : Buffer.from(value).toString("hex"))].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) % 1000000007, 7)}`,
    now: () => state.now,
  };
  return { io, disk, calls, state };
}

const regular = (b, stamp = `${b.length}|1790000000|1790000000|42`) => ({ type: "Regular File", stamp, bytes: b });
const STAT = ["stat", "-L", "-f", "%HT|%z|%m|%c|%i"];

async function start(io, sleep = () => new Promise(() => {})) {
  const previews = createPreviews(io);
  const seen = { notified: 0 };
  previews.serve(() => { seen.notified += 1; }, sleep);
  await pump();
  return { previews, seen };
}

async function ask(previews, sources) {
  for (const source of sources) previews.shown(source);
  await pump();
}

const picture = (b, media = "image/png") => ({ media, data: b64(b) });
const work = (calls) => calls.filter(([command]) => command !== "mkdir" && command !== "find");

test("the worker clears links and wrappers unused for 30 days, inside its own folder only", async () => {
  const { io, calls } = fake();
  await start(io);
  assert.deepEqual(calls, [
    ["mkdir", ROOT],
    ["find", ROOT, "-mindepth", "1", "-maxdepth", "1", "(", "-type", "l", "-o", "-type", "f", ")", "-mtime", `+${KEEP_DAYS}`, "-delete"],
  ]);
});

test("a worker whose view closes during the folder's mkdir runs no cleanup and ends", async () => {
  const { io, calls } = fake();
  let open = true;
  const mkdir = io.mkdir;
  io.mkdir = async (path) => {
    await mkdir(path);
    open = false;
  };
  const served = createPreviews(io).serve(() => {}, () => new Promise(() => {}), () => open);
  assert.equal(await served, undefined);
  assert.deepEqual(calls, [["mkdir", ROOT]]);
});

test("a worker whose view stays open through the mkdir runs the cleanup", async () => {
  const { io, calls } = fake();
  createPreviews(io).serve(() => {}, () => new Promise(() => {}), () => true);
  await pump();
  assert.deepEqual(calls.map(([command]) => command), ["mkdir", "find"]);
});

test("a pasted image with no file is drawn whole through an SVG wrapper around its transcript data", async () => {
  const { io, disk, calls } = fake();
  const image = png(640, 480);
  const source = picture(image);
  const { previews, seen } = await start(io);
  assert.equal(previews.shown(source), null);
  await pump();
  const name = `${io.hash(image)}.svg`;
  assert.equal(previews.shown(source), `${FOLDER}/${name}`);
  assert.equal(seen.notified, 1);
  assert.deepEqual(work(calls), [["write", `${ROOT}/${name}`, wrapper({ mime: "image/png", width: 640, height: 480 }, source.data).length]]);
  assert.equal(Buffer.from(disk.get(`${ROOT}/${name}`)).toString(), wrapper({ mime: "image/png", width: 640, height: 480 }, source.data));
  assert.deepEqual([...disk.keys()], [`${ROOT}/${name}`]);
});

test("a wrapper uses the format the bytes show, not the one the transcript names", async () => {
  const { io, disk } = fake();
  const source = picture(jpeg(30, 20), "image/png");
  const { previews } = await start(io);
  await ask(previews, [source]);
  assert.match(Buffer.from([...disk.values()][0]).toString(), /href="data:image\/jpeg;base64,/);
});

test("a wrapper already on disk is reused and touched", async () => {
  const { io, disk, calls } = fake();
  const image = png(10, 10);
  disk.set(`${ROOT}/${io.hash(image)}.svg`, bytes("<svg/>"));
  const source = picture(image);
  const { previews } = await start(io);
  await ask(previews, [source]);
  assert.equal(previews.shown(source), `${FOLDER}/${io.hash(image)}.svg`);
  assert.deepEqual(work(calls), [["touch", `${ROOT}/${io.hash(image)}.svg`]]);
});

test("a pasted image is drawn as it is, even when it declares a huge size or holds an unsafe SVG, on a canvas the panel caps", async () => {
  const { io, disk } = fake();
  const bomb = picture(png(60000, 60000));
  const wide = picture(png(60000, 30000));
  const vector = picture(svg('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="32"><image href="/Users/me/secret.png"/></svg>'), "image/svg+xml");
  const unknown = picture(bytes("bytes with no header Herdr knows"), "image/webp");
  const { previews } = await start(io);
  await ask(previews, [bomb, wide, vector, unknown]);
  const text = (source) => Buffer.from(disk.get(`${io.root}/${previews.shown(source).split("/").at(-1)}`)).toString();
  assert.equal(text(bomb), wrapper({ mime: "image/png", width: MAX_WRAPPER_SIDE, height: MAX_WRAPPER_SIDE }, bomb.data));
  assert.equal(text(wide), wrapper({ mime: "image/png", width: 4096, height: 2048 }, wide.data));
  assert.equal(text(vector), wrapper({ mime: "image/svg+xml", width: 64, height: 32 }, vector.data));
  assert.equal(text(unknown), wrapper({ mime: "image/webp", width: DEFAULT_SIDE, height: DEFAULT_SIDE }, unknown.data));
});

test("a pasted image of an unknown kind, not in plain base64 or empty is refused for good and writes nothing", async () => {
  const { io, calls, state } = fake();
  const sources = [
    picture(png(10, 10), "image/tiff"),
    { media: "image/png", data: `${b64(png(10, 10))}"/><image href="/etc/x` },
    { media: "image/png", data: "" },
    { media: "image/png", data: "====" },
  ];
  const { previews, seen } = await start(io);
  await ask(previews, sources);
  for (const source of sources) assert.equal(previews.shown(source), null);
  assert.equal(seen.notified, 0);
  assert.deepEqual(work(calls), []);
  state.now += MAX_RETRY_MS * 10;
  await ask(previews, sources);
  assert.deepEqual(work(calls), [], "a refused image is never tried again");
});

test("a local image is linked where it lies, named by its path, size and change time", async () => {
  const path = "/shots/Shot 1.png";
  const { io, disk, calls } = fake({ files: { [path]: regular(png(1970, 220)) } });
  const { previews } = await start(io);
  await ask(previews, [path]);
  const name = `${io.hash(`${path}|${png(1970, 220).length}|1790000000|1790000000|42`)}.png`;
  assert.equal(previews.shown(path), `${FOLDER}/${name}`);
  assert.deepEqual(work(calls), [[...STAT, path], ["read", path], ["ln", "-s", path, `${ROOT}/${name}`]]);
  assert.deepEqual([...disk.entries()], [[`${ROOT}/${name}`, { link: path }]]);
});

test("a local image takes its link's extension from its content", async () => {
  const path = "/shots/really-a-webp.png";
  const { io, calls } = fake({ files: { [path]: regular(vp8(30, 20)) } });
  const { previews } = await start(io);
  await ask(previews, [path]);
  assert.match(previews.shown(path), /\.webp$/);
  assert.ok(calls.some(([command, , , link]) => command === "ln" && link.endsWith(".webp")));
});

test("a local image whose link is on disk costs a stat, a read and a touch of the link itself", async () => {
  const path = "/shots/a.png";
  const image = png(20, 10);
  const { io, disk, calls } = fake({ files: { [path]: regular(image) } });
  const name = `${io.hash(`${path}|${image.length}|1790000000|1790000000|42`)}.png`;
  disk.set(`${ROOT}/${name}`, { link: path });
  const { previews } = await start(io);
  await ask(previews, [path]);
  assert.equal(previews.shown(path), `${FOLDER}/${name}`);
  assert.deepEqual(work(calls), [[...STAT, path], ["read", path], ["touch", "-h", `${ROOT}/${name}`]]);
});

test("a local image is checked again after a while, and a change of size or time links it under a new name", async () => {
  const path = "/shots/a.png";
  const { io, calls, state } = fake({ files: { [path]: regular(png(20, 10), "100|1790000000|1790000000|42") } });
  const { previews, seen } = await start(io);
  await ask(previews, [path]);
  const first = previews.shown(path);
  const mark = calls.length;
  state.now += RECHECK_MS - 1;
  await ask(previews, [path]);
  assert.equal(calls.length, mark, "no stat before the recheck time");
  state.now += 1;
  await ask(previews, [path]);
  assert.deepEqual(calls.slice(mark), [[...STAT, path]], "an unchanged file costs one stat");
  assert.equal(previews.shown(path), first);
  const names = new Set([first]);
  for (const stamp of ["200|1790000000|1790000000|42", "200|1790000001|1790000001|42"]) {
    state.files[path] = regular(png(40, 20), stamp);
    state.now += RECHECK_MS;
    await ask(previews, [path]);
    names.add(previews.shown(path));
  }
  assert.equal(names.size, 3);
  assert.equal(calls.filter(([command]) => command === "ln").length, 3);
  assert.equal(seen.notified, 3);
});

test("a local image that turns into a size bomb loses its thumbnail at the next check", async () => {
  const path = "/shots/a.png";
  const { io, calls, state } = fake({ files: { [path]: regular(png(20, 10), "100|1") } });
  const { previews } = await start(io);
  await ask(previews, [path]);
  assert.notEqual(previews.shown(path), null);
  state.files[path] = regular(png(60000, 60000), "100|2");
  state.now += RECHECK_MS;
  await ask(previews, [path]);
  assert.equal(previews.shown(path), null);
  assert.equal(calls.filter(([command]) => command === "ln").length, 1);
});

test("a local image that is missing at first shows once it appears, after its wait", async () => {
  const path = "/shots/late.png";
  const { io, state } = fake();
  const { previews } = await start(io);
  await ask(previews, [path]);
  assert.equal(previews.shown(path), null);
  state.files[path] = regular(png(10, 10));
  state.now += RETRY_MS - 1;
  await ask(previews, [path]);
  assert.equal(previews.shown(path), null);
  state.now += 1;
  await ask(previews, [path]);
  assert.notEqual(previews.shown(path), null);
});

test("a link that cannot be made is retried, and each further miss doubles the wait up to its ceiling", async () => {
  const path = "/shots/a.png";
  const { io, calls, state } = fake({ links: false, files: { [path]: regular(png(10, 10)) } });
  const { previews } = await start(io);
  const tries = () => calls.filter(([command]) => command === "ln").length;
  await ask(previews, [path]);
  assert.equal(previews.shown(path), null);
  let wait = RETRY_MS;
  for (let round = 1; round < 10; round += 1) {
    state.now += wait - 1;
    await ask(previews, [path]);
    assert.equal(tries(), round, `round ${round} early`);
    state.now += 1;
    await ask(previews, [path]);
    assert.equal(tries(), round + 1, `round ${round}`);
    wait = Math.min(wait * 2, MAX_RETRY_MS);
  }
  assert.equal(wait, MAX_RETRY_MS);
  state.links = true;
  state.now += MAX_RETRY_MS;
  await ask(previews, [path]);
  assert.notEqual(previews.shown(path), null);
});

test("an empty, oversized, special, bomb or unsafe local file is never linked, and only a stat checks it again", async () => {
  const files = {
    "/shots/empty.png": { type: "Regular File", stamp: "0|1", bytes: new Uint8Array(0) },
    "/shots/huge.png": { type: "Regular File", stamp: `${MAX_BYTES + 1}|1`, bytes: png(10, 10) },
    "/shots/pipe.png": { type: "Fifo File", stamp: "0|1", bytes: png(10, 10) },
    "/shots/dir.png": { type: "Directory", stamp: "64|1", bytes: png(10, 10) },
    "/shots/bomb.png": regular(png(60000, 60000)),
    "/shots/peek.svg": regular(svg('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><image href="/Volumes/share/x.png"/></svg>')),
  };
  const { io, calls, state } = fake({ files });
  const paths = Object.keys(files);
  const { previews } = await start(io);
  await ask(previews, paths);
  for (const path of paths) assert.equal(previews.shown(path), null, path);
  const reads = calls.filter(([command]) => command === "read").map(([, path]) => path).sort();
  assert.deepEqual(reads, ["/shots/bomb.png", "/shots/peek.svg"]);
  state.now += RECHECK_MS;
  await ask(previews, paths);
  assert.ok(!calls.some(([command]) => command === "ln" || command === "write"));
  assert.equal(calls.filter(([command]) => command === "stat").length, paths.length * 2);
  assert.equal(calls.filter(([command]) => command === "read").length, 2);
  state.files["/shots/max.png"] = regular(png(10, 10), `${MAX_BYTES}|1`);
  await ask(previews, ["/shots/max.png"]);
  assert.notEqual(previews.shown("/shots/max.png"), null);
});

test("a write or command that throws counts as a miss, never as an error", async () => {
  const { io, state } = fake({ full: true, files: { "/shots/a.png": regular(png(10, 10)) } });
  const source = picture(png(10, 10));
  const { previews } = await start(io);
  await ask(previews, [source]);
  assert.equal(previews.shown(source), null);
  state.full = false;
  state.throws = true;
  state.now += RETRY_MS;
  await ask(previews, [source, "/shots/a.png"]);
  assert.equal(previews.shown("/shots/a.png"), null);
  state.throws = false;
  state.now += MAX_RETRY_MS;
  await ask(previews, [source, "/shots/a.png"]);
  assert.notEqual(previews.shown(source), null);
  assert.notEqual(previews.shown("/shots/a.png"), null);
});

test("the newest request is prepared first, and a source asked for twice is prepared once", async () => {
  const { io, calls } = fake();
  const older = picture(png(10, 10));
  const newer = picture(png(20, 20));
  const previews = createPreviews(io);
  for (const source of [older, newer, older]) assert.equal(previews.shown(source), null);
  previews.serve(() => {});
  await pump();
  assert.deepEqual(calls.filter(([command]) => command === "write").map(([, path]) => path), [`${ROOT}/${io.hash(png(20, 20))}.svg`, `${ROOT}/${io.hash(png(10, 10))}.svg`]);
});

const HEAD = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="10" height="10">';

test("inspect measures the real SVG root, not one inside a comment or cut short by a quoted >", () => {
  assert.equal(inspect(svg('<!-- <svg width="1" height="1"> --><svg xmlns="http://www.w3.org/2000/svg" width="50000" height="50000"/>')), null);
  assert.equal(inspect(svg('<svg xmlns="http://www.w3.org/2000/svg" a=">" width="50000" height="50000"/>')), null);
  assert.deepEqual(inspect(svg('<!-- <svg width="50000" height="50000"> --><svg xmlns="http://www.w3.org/2000/svg" title="a > b" width="30" height="20"/>')), { ext: "svg", mime: "image/svg+xml", width: 30, height: 20 });
  for (const root of [
    '<svg xmlns="http://www.w3.org/2000/svg" width="10" width="50000" height="10"/>',
    '<svg xmlns="http://www.w3.org/2000/svg" width=10 height="10"/>',
    '<svg xmlns="http://www.w3.org/2000/svg" width="10"height="10"/>',
    '<svg xmlns="http://www.w3.org/2000/svg" width="10',
  ]) assert.equal(inspect(svg(root)), null, root);
});

test("inspect refuses any XML character reference in an SVG", () => {
  assert.equal(inspect(svg(`${HEAD}<rect style="fill:&#117;rl(/etc/x.svg#g)"/></svg>`)), null);
  assert.equal(inspect(svg(`${HEAD}<style>@imp&#111;rt 'https://tracker.test/a.css';</style></svg>`)), null);
  assert.equal(inspect(svg(`${HEAD}<rect style="fill:&#x75;rl(/x)"/></svg>`)), null);
  assert.ok(inspect(svg(`${HEAD}<text>a &amp; b &lt; c</text></svg>`)));
});

test("inspect caps the fragment references an SVG holds, so chained references cannot fan out", () => {
  const refs = (count, make) => Array.from({ length: count }, (_, i) => make(i)).join("");
  const use = () => '<use href="#a"/>';
  assert.ok(inspect(svg(`${HEAD}<path id="a" d="M0 0"/>${refs(MAX_REFS, use)}</svg>`)));
  assert.equal(inspect(svg(`${HEAD}<path id="a" d="M0 0"/>${refs(MAX_REFS + 1, use)}</svg>`)), null);
  assert.equal(inspect(svg(`${HEAD}<path id="a"/>${refs(MAX_REFS + 1, () => '<USE href="#a"/>')}</svg>`)), null);
  assert.equal(inspect(svg(`${HEAD}<filter id="f">${refs(MAX_REFS + 1, () => '<feImage href="#a"/>')}</filter><path id="a"/></svg>`)), null, "feImage references count");
  assert.equal(inspect(svg(`${HEAD}<g id="a"/>${refs(MAX_REFS + 1, () => '<rect mask="url(#a)" clip-path="url(#a)"/>')}</svg>`)), null, "url(#) references count");
  const level = (n) => `<g id="g${n}"><use href="#g${n - 1}"/><use href="#g${n - 1}"/></g>`;
  assert.equal(inspect(svg(`${HEAD}<g id="g0"><rect/></g>${[1, 2, 3, 4, 5, 6, 7, 8].map(level).join("")}</svg>`)), null, "eight levels of two uses");
  const ten = (n) => `<g id="g${n}">${refs(10, () => `<use href="#g${n - 1}"/>`)}</g>`;
  assert.equal(inspect(svg(`${HEAD}<g id="g0"><rect/></g>${[1, 2, 3].map(ten).join("")}</svg>`)), null, "levels of ten uses");
});

test("inspect refuses a prefixed element, and keeps xmlns and xlink attributes working", () => {
  const prefixed = Array.from({ length: 17 }, () => '<s:use xmlns:s="http://www.w3.org/2000/svg" href="#a"/>').join("");
  assert.equal(inspect(svg(`${HEAD}<path id="a"/>${prefixed}</svg>`)), null);
  assert.equal(inspect(svg(`${HEAD}<s:rect xmlns:s="http://www.w3.org/2000/svg"></s:rect></svg>`)), null);
  assert.equal(inspect(svg('<s:svg xmlns:s="http://www.w3.org/2000/svg" width="10" height="10"/>')), null);
  assert.ok(inspect(svg(`${HEAD}<path id="a"/><use xlink:href="#a"/></svg>`)));
});

test("inspect reads width, height and viewBox by their exact names, and refuses look-alikes", () => {
  assert.equal(inspect(svg('<svg xmlns="http://www.w3.org/2000/svg" WIDTH="1" HEIGHT="1" viewBox="0 0 16000 16000"/>')), null);
  assert.equal(inspect(svg('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1" viewbox="0 0 16000 16000"/>')), null);
  assert.equal(inspect(svg('<svg xmlns="http://www.w3.org/2000/svg" Width="10" height="10"/>')), null);
  assert.deepEqual(inspect(svg('<svg xmlns="http://www.w3.org/2000/svg" width="100%" viewBox="0 0 40 30"/>')), { ext: "svg", mime: "image/svg+xml", width: 40, height: 30 });
});

test("fit caps the longer side of a wrapper canvas and keeps the ratio", () => {
  assert.deepEqual(fit(640, 480), { width: 640, height: 480 });
  assert.deepEqual(fit(MAX_WRAPPER_SIDE, 10), { width: MAX_WRAPPER_SIDE, height: 10 });
  assert.deepEqual(fit(60000, 60000), { width: 4096, height: 4096 });
  assert.deepEqual(fit(10, 81920), { width: 1, height: 4096 });
  assert.deepEqual(fit(1, 100000), { width: 1, height: 4096 });
});

test("a path whose earlier read has not settled starts no second read", async () => {
  const path = "/shots/slow.png";
  const { io, calls, state } = fake({ files: { [path]: { ...regular(png(10, 10)), read: () => new Promise(() => {}) } } });
  const { previews } = await start(io, () => Promise.resolve());
  await ask(previews, [path]);
  for (let i = 1; i < 4; i += 1) {
    state.now += MAX_RETRY_MS;
    state.files[path] = { ...state.files[path], stamp: `10|${i}|${i}|42` };
    await ask(previews, [path]);
  }
  assert.equal(calls.filter(([command]) => command === "read").length, 1);
  assert.equal(previews.shown(path), null);
});

test("inspect refuses the SVG rule's tokens in any letter case", () => {
  for (const body of [
    "<SCRIPT>x</SCRIPT>",
    '<image HREF="/etc/x.png"/>',
    '<rect fill="URL(/x.svg#g)"/>',
    "<style>@IMPORT 'https://tracker.test/a.css';</style>",
    "<FOREIGNOBJECT/>",
  ]) assert.equal(inspect(svg(`${HEAD}${body}</svg>`)), null, body);
  assert.equal(inspect(svg(`<!doctype svg>${HEAD}</svg>`)), null);
});

test("inspect refuses unquoted and mismatched href values", () => {
  for (const body of ["<use href=#a/>", "<image href=https://tracker.test/p.png/>", `<use href="#a'/>`, `<use href='#a"/>`]) assert.equal(inspect(svg(`${HEAD}${body}</svg>`)), null, body);
});

test("inspect refuses an SVG that holds a DOCTYPE", () => {
  assert.equal(inspect(svg(`<?xml version="1.0"?><!DOCTYPE svg>${HEAD}</svg>`)), null);
});

test("inspect refuses an SVG that declares an ENTITY", () => {
  assert.equal(inspect(svg(`${HEAD}<!ENTITY e "x"></svg>`)), null);
});

test("measure walks JPEG segments to the frame header, and stops on anything malformed", () => {
  const soi = [0xff, 0xd8];
  const app = (n) => [0xff, 0xe0 + (n % 16), ...u16be(6), 0, 0, 0, 0];
  const sof = (w, h) => [0xff, 0xc0, ...u16be(17), 8, ...u16be(h), ...u16be(w), ...Array(12).fill(0)];
  const size = (...parts) => { const found = measure(bytes(soi, ...parts)); return found && [found.width ?? null, found.height ?? null]; };
  assert.deepEqual(size(app(0), sof(64, 48)), [64, 48]);
  assert.deepEqual(size(...Array.from({ length: 200 }, (_, i) => app(i)), sof(640, 480)), [640, 480], "SOF after many APPn segments");
  assert.deepEqual(size(app(0), [0xff, 0xff, 0xff], sof(32, 16)), [32, 16], "0xFF fill bytes before a marker");
  assert.deepEqual(size(app(0), [0xff, 0xd0, 0xff, 0xd7, 0xff, 0xd8], sof(8, 4)), [8, 4], "RSTn and SOI inside the walk");
  assert.deepEqual(size(app(0), [0xff, 0xe1, 0, 0], sof(8, 4)), [null, null], "a zero-length segment");
  assert.deepEqual(size(app(0), [0xff, 0xe1, 0xff, 0xf0], Array(20).fill(0)), [null, null], "a length past the end");
  assert.deepEqual(size(app(0), [0xff, 0xd9], sof(8, 4)), [null, null], "EOI before SOF");
  assert.deepEqual(size(app(0), [0x12, 0x34], sof(8, 4)), [null, null], "a non-0xFF byte where a marker belongs");
  assert.equal(inspect(bytes(soi, app(0), [0xff, 0xd9], sof(8, 4))), null);
});

test("a local file whose read returns more than the limit is refused, whatever stat said", async () => {
  const path = "/shots/grew.png";
  const big = new Uint8Array(MAX_BYTES + 1);
  big.set(png(10, 10));
  const { io, calls } = fake({ files: { [path]: { ...regular(png(10, 10), "100|1|1|1"), bytes: big } } });
  const { previews } = await start(io);
  await ask(previews, [path]);
  assert.equal(previews.shown(path), null);
  assert.ok(!calls.some(([command]) => command === "ln"));
});

test("a read that never ends, such as a FIFO swapped in after stat, times out as a miss", async () => {
  const path = "/shots/swap.png";
  const { io, state, calls } = fake({ files: { [path]: { ...regular(png(10, 10)), read: () => new Promise(() => {}) } } });
  const waits = [];
  const { previews } = await start(io, (ms) => { waits.push(ms); return Promise.resolve(); });
  await ask(previews, [path]);
  assert.equal(previews.shown(path), null);
  assert.deepEqual(waits, [TIMEOUT_MS]);
  state.files[path] = { type: "Fifo File", stamp: "0|2|2|43", bytes: new Uint8Array(0) };
  state.now += RETRY_MS;
  await ask(previews, [path]);
  assert.equal(previews.shown(path), null);
  assert.equal(calls.filter(([command]) => command === "read").length, 1);
});

test("a change of ctime alone, with size and mtime restored, is inspected again", async () => {
  const path = "/shots/a.png";
  const { io, calls, state } = fake({ files: { [path]: regular(png(20, 10), "100|1790000000|1790000000|42") } });
  const { previews } = await start(io);
  await ask(previews, [path]);
  assert.notEqual(previews.shown(path), null);
  state.files[path] = regular(png(60000, 60000), "100|1790000000|1790000099|42");
  state.now += RECHECK_MS;
  await ask(previews, [path]);
  assert.equal(calls.filter(([command]) => command === "read").length, 2);
  assert.equal(previews.shown(path), null);
  state.files[path] = regular(png(20, 10), "100|1790000000|1790000099|77");
  state.now += RECHECK_MS;
  await ask(previews, [path]);
  assert.equal(calls.filter(([command]) => command === "read").length, 3, "a new inode is inspected too");
});

test("a source asked for while it is being prepared is prepared once", async () => {
  const path = "/shots/a.png";
  let open;
  const { io, calls, state } = fake({ files: { [path]: regular(png(10, 10)) } });
  state.gate = new Promise((resolve) => { open = resolve; });
  const { previews } = await start(io);
  previews.shown(path);
  await pump();
  assert.equal(calls.filter(([command]) => command === "stat").length, 1);
  for (let i = 0; i < 3; i += 1) assert.equal(previews.shown(path), null);
  state.gate = null;
  open();
  await pump();
  assert.notEqual(previews.shown(path), null);
  assert.equal(calls.filter(([command]) => command === "stat").length, 1);
  assert.equal(calls.filter(([command]) => command === "ln").length, 1);
});

test("a prepared image reports the size it draws at: a wrapper its capped canvas, a local file its declared size", async () => {
  const path = "/shots/wide.png";
  const { io } = fake({ files: { [path]: regular(png(1970, 220)) } });
  const small = picture(png(640, 480));
  const huge = picture(png(60000, 30000));
  const { previews } = await start(io);
  for (const source of [small, huge, path]) assert.equal(previews.size(source), null, "no size before it is prepared");
  await ask(previews, [small, huge, path]);
  assert.deepEqual(previews.size(small), { width: 640, height: 480 });
  assert.deepEqual(previews.size(huge), { width: MAX_WRAPPER_SIDE, height: MAX_WRAPPER_SIDE / 2 });
  assert.deepEqual(previews.size(path), { width: 1970, height: 220 });
});

test("a local image keeps its size across an unchanged recheck and reports none once it is refused", async () => {
  const path = "/shots/a.png";
  const { io, state } = fake({ files: { [path]: regular(png(20, 10), "100|1") } });
  const { previews } = await start(io);
  await ask(previews, [path]);
  assert.deepEqual(previews.size(path), { width: 20, height: 10 });
  state.now += RECHECK_MS;
  await ask(previews, [path]);
  assert.deepEqual(previews.size(path), { width: 20, height: 10 }, "an unchanged file keeps its size");
  state.files[path] = regular(png(60000, 60000), "100|2");
  state.now += RECHECK_MS;
  await ask(previews, [path]);
  assert.equal(previews.size(path), null);
});
