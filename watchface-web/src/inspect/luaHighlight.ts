export type LuaTokenKind = 'plain' | 'comment' | 'string' | 'keyword' | 'number' | 'function';

export interface LuaToken {
  text: string;
  kind: LuaTokenKind;
}

const LUA_TOKEN_PATTERN =
  /(--[^\n]*)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|\b(local|function|end|if|then|else|elseif|for|do|while|return|nil|true|false|and|or|not|in|break|repeat|until)\b|\b(\d+(?:\.\d+)?)\b|([A-Za-z_]\w*)(?=\s*\()/g;

export function tokenizeLuaLine(line: string): LuaToken[] {
  const tokens: LuaToken[] = [];
  const pattern = new RegExp(LUA_TOKEN_PATTERN.source, 'g');
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(line)) !== null) {
    if (match[0].length === 0) {
      pattern.lastIndex += 1;
      continue;
    }
    if (match.index > last) {
      tokens.push({ text: line.slice(last, match.index), kind: 'plain' });
    }
    if (match[1]) {
      tokens.push({ text: match[1], kind: 'comment' });
    } else if (match[2]) {
      tokens.push({ text: match[2], kind: 'string' });
    } else if (match[3]) {
      tokens.push({ text: match[3], kind: 'keyword' });
    } else if (match[4]) {
      tokens.push({ text: match[4], kind: 'number' });
    } else if (match[5]) {
      tokens.push({ text: match[5], kind: 'function' });
    }
    last = match.index + match[0].length;
    if (match[1]) break;
  }
  if (last < line.length) {
    tokens.push({ text: line.slice(last), kind: 'plain' });
  }
  return tokens;
}

export function splitLuaLines(content: string): string[] {
  const normalized = content.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}
