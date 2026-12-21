/**
 * Minimal Luau table-literal parser / serializer covering the subset used by
 * OmniWM's machine-generated settings.luau: tables (keyed or positional),
 * double-quoted strings, numbers, booleans, nil and `--` comments.
 *
 * Tables with only positional entries (or no entries) become arrays; tables
 * with only keyed entries become objects. Serialization reproduces OmniWM's
 * style: 4-space indent, keys sorted, trailing commas, `{}` for empty tables.
 */

export type LuauValue = string | number | boolean | null | LuauValue[] | { [key: string]: LuauValue };

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const RESERVED = new Set([
  "and",
  "break",
  "do",
  "else",
  "elseif",
  "end",
  "false",
  "for",
  "function",
  "if",
  "in",
  "local",
  "nil",
  "not",
  "or",
  "repeat",
  "return",
  "then",
  "true",
  "until",
  "while",
  "continue",
]);

export class LuauParseError extends Error {}

export function parseValue(src: string, start: number): { value: LuauValue; end: number } {
  let i = start;

  const fail = (msg: string): never => {
    const line = src.slice(0, i).split("\n").length;
    throw new LuauParseError(`${msg} (line ${line})`);
  };

  const skip = () => {
    for (;;) {
      while (i < src.length && /\s/.test(src[i])) i++;
      if (src.startsWith("--", i)) {
        if (src.startsWith("--[[", i)) {
          const close = src.indexOf("]]", i);
          i = close === -1 ? src.length : close + 2;
        } else {
          while (i < src.length && src[i] !== "\n") i++;
        }
        continue;
      }
      break;
    }
  };

  const parseString = (): string => {
    const quote = src[i];
    i++;
    let out = "";
    while (i < src.length && src[i] !== quote) {
      const c = src[i];
      if (c === "\n") fail("Unterminated string");
      if (c === "\\") {
        i++;
        const e = src[i];
        const map: Record<string, string> = { n: "\n", t: "\t", r: "\r", "\\": "\\", '"': '"', "'": "'", "0": "\0" };
        if (e in map) {
          out += map[e];
          i++;
        } else if (e === "u" && src[i + 1] === "{") {
          const close = src.indexOf("}", i);
          out += String.fromCodePoint(parseInt(src.slice(i + 2, close), 16));
          i = close + 1;
        } else {
          fail(`Unsupported escape \\${e}`);
        }
        continue;
      }
      out += c;
      i++;
    }
    if (src[i] !== quote) fail("Unterminated string");
    i++;
    return out;
  };

  const parseAny = (): LuauValue => {
    skip();
    const c = src[i];
    if (c === "{") return parseTable();
    if (c === '"' || c === "'") return parseString();
    const num = /^-?(0x[0-9a-fA-F]+|\d+(\.\d+)?([eE][+-]?\d+)?)/.exec(src.slice(i, i + 64));
    if (num) {
      i += num[0].length;
      return Number(num[0]);
    }
    for (const [word, val] of [
      ["true", true],
      ["false", false],
      ["nil", null],
    ] as const) {
      if (src.startsWith(word, i) && !/[A-Za-z0-9_]/.test(src[i + word.length] ?? "")) {
        i += word.length;
        return val;
      }
    }
    return fail(`Unexpected token "${src.slice(i, i + 20)}"`);
  };

  const parseTable = (): LuauValue => {
    i++; // {
    const arr: LuauValue[] = [];
    const obj: Record<string, LuauValue> = {};
    let keyed = false;
    for (;;) {
      skip();
      if (src[i] === "}") {
        i++;
        break;
      }
      let key: string | undefined;
      if (src[i] === "[") {
        i++;
        skip();
        const k = parseAny();
        skip();
        if (src[i] !== "]") fail("Expected ]");
        i++;
        key = String(k);
      } else {
        const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i, i + 256));
        if (m && !["true", "false", "nil"].includes(m[0])) {
          const after = i + m[0].length;
          const rest = /^\s*=(?!=)/.exec(src.slice(after, after + 64));
          if (rest) {
            key = m[0];
            i = after;
          }
        }
      }
      if (key !== undefined) {
        skip();
        if (src[i] !== "=") fail("Expected =");
        i++;
        keyed = true;
        obj[key] = parseAny();
      } else {
        arr.push(parseAny());
      }
      skip();
      if (src[i] === "," || src[i] === ";") {
        i++;
      } else if (src[i] !== "}") {
        fail("Expected , or }");
      }
    }
    if (keyed && arr.length) fail("Mixed keyed/positional tables are not supported");
    return keyed ? obj : arr;
  };

  const value = parseAny();
  return { value, end: i };
}

function quote(s: string): string {
  return (
    '"' +
    s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/\t/g, "\\t") +
    '"'
  );
}

function formatKey(k: string): string {
  return IDENT.test(k) && !RESERVED.has(k) ? k : `[${quote(k)}]`;
}

export function serialize(value: LuauValue, indent = 0, unit = "    "): string {
  if (value === null) return "nil";
  if (typeof value === "string") return quote(value);
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "0";
  if (typeof value === "boolean") return value ? "true" : "false";
  const pad = unit.repeat(indent + 1);
  const entries: string[] = Array.isArray(value)
    ? value.map((v) => `${pad}${serialize(v, indent + 1, unit)},\n`)
    : Object.keys(value)
        .filter((k) => value[k] !== null && value[k] !== undefined)
        .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
        .map((k) => `${pad}${formatKey(k)} = ${serialize(value[k], indent + 1, unit)},\n`);
  if (entries.length === 0) return "{}";
  return `{\n${entries.join("")}${unit.repeat(indent)}}`;
}
