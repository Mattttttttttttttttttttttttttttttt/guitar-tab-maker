const NAME = /^[A-Za-z_]\w*$/;
const isRoot = word => word.toUpperCase() === 'R';
const isString = word => /^[1-6]$/.test(word);

/*
 * Variables are declared once, as typed text: "x, y?" where ? marks an optional one.
 * Lane labels use them:
 *   R, 3, x       one root, string or variable
 *   x-1, R+2      a string counted from it; strings that fall off the neck are skipped
 *   1~R           every string from one to the other
 *   R&x&3         several together
 *   -R&x          every string except those
 */
export function parseVariables(text) {
  const params = [];
  const optional = [];
  for (const token of text.split(/[\s,]+/).filter(Boolean)) {
    const isOptional = token.endsWith('?');
    const name = isOptional ? token.slice(0, -1) : token;
    if (!NAME.test(name) || isRoot(name)) return { error: `“${token}” is not a valid variable name.` };
    if (params.includes(name)) return { error: `Variable ${name} is declared twice.` };
    params.push(name);
    if (isOptional) optional.push(name);
  }
  return { params, optional };
}

export function formatVariables(basic) {
  return basic.params.map(name => (basic.optional?.includes(name) ? `${name}?` : name)).join(', ');
}

function parseExpression(text, params) {
  const shown = text.trim();
  const match = shown.match(/^([A-Za-z_]\w*|\d+)((?:\s*[+-]\s*\d+)*)$/);
  if (!match) return { error: `“${shown}” is not R, a string from 1 to 6 or a variable, with an optional +1 or -1 after it.` };
  const [, word, math] = match;

  let atom;
  if (isRoot(word)) atom = 'R';
  else if (isString(word)) atom = Number(word);
  else if (params.includes(word)) atom = `$${word}`;
  else if (NAME.test(word)) return { error: `${word} is not a variable. Add it to Variables.` };
  else return { error: `“${word}” is not R, a string from 1 to 6 or a variable.` };

  const add = [...math.matchAll(/([+-])\s*(\d+)/g)].reduce((sum, [, sign, digits]) => sum + (sign === '-' ? -1 : 1) * Number(digits), 0);
  return { atom: add ? { base: atom, add } : atom };
}

export function parseLaneLabel(text, params) {
  const raw = text.trim();
  const except = raw.startsWith('-');
  const terms = (except ? raw.slice(1) : raw).split('&').map(t => t.trim());
  if (terms.every(term => !term)) return { error: 'Type R, a string from 1 to 6, or a variable.' };

  const atoms = [];
  for (const term of terms) {
    const ends = term.split('~');
    if (ends.length > 2 || ends.some(end => !end.trim())) return { error: `“${term}” is not a range. Use two ends, like 1~R.` };
    const parsed = ends.map(end => parseExpression(end, params));
    const failed = parsed.find(result => result.error);
    if (failed) return failed;
    atoms.push(parsed.length === 2 ? { range: parsed.map(result => result.atom) } : parsed[0].atom);
  }
  return { lane: except ? { except: atoms } : { of: atoms } };
}

function formatAtom(atom) {
  if (atom.range) return atom.range.map(formatAtom).join('~');
  if (atom.add !== undefined) return `${formatAtom(atom.base)}${atom.add > 0 ? '+' : '-'}${Math.abs(atom.add)}`;
  return typeof atom === 'string' && atom.startsWith('$') ? atom.slice(1) : String(atom);
}

export function formatLane(lane) {
  const text = (lane.of ?? lane.except).map(formatAtom).join('&');
  return lane.except ? `-${text}` : text;
}

export function isSingleStringLane(text) {
  return /^(?:[1-6]|R)$/i.test(text.trim());
}

export function compileLanes(texts, params) {
  const lanes = [];
  for (const [i, text] of texts.entries()) {
    const parsed = parseLaneLabel(text, params);
    if (parsed.error) return { error: `Lane ${i + 1}: ${parsed.error}` };
    lanes.push(parsed.lane);
  }
  return { lanes };
}

/* Pieces of typed text with a kind each, for syntax colouring */
export function tokenizeLane(text, params) {
  const pieces = [];
  let previous = '';
  for (const [piece] of text.matchAll(/[A-Za-z_]\w*|\d+|\s+|./g)) {
    let kind = 'bad';
    let variable = -1;
    let next = previous;
    if (/^\s+$/.test(piece)) {
      kind = 'space';
    } else if (piece === '&' || piece === '~') {
      kind = 'op';
      next = 'join';
    } else if (piece === '-' && previous === '') {
      kind = 'op';
      next = 'join';
    } else if ((piece === '+' || piece === '-') && previous === 'atom') {
      kind = 'op';
      next = 'math';
    } else if (previous === 'math' && /^\d+$/.test(piece)) {
      kind = 'num';
      next = 'atom';
    } else if (previous !== 'math' && isRoot(piece)) {
      kind = 'root';
      next = 'atom';
    } else if (previous !== 'math' && isString(piece)) {
      kind = 'string';
      next = 'atom';
    } else if (previous !== 'math' && params.includes(piece)) {
      kind = 'var';
      variable = params.indexOf(piece);
      next = 'atom';
    }
    previous = kind === 'space' ? previous : next;
    pieces.push({ text: piece, kind, variable });
  }
  return pieces;
}

export function tokenizeVariables(text) {
  const seen = [];
  const pieces = [];
  for (const [piece] of text.matchAll(/[A-Za-z_]\w*\??|\s+|./g)) {
    const name = piece.replace(/\?$/, '');
    let kind = 'bad';
    let variable = -1;
    if (/^\s+$/.test(piece)) kind = 'space';
    else if (piece === ',') kind = 'op';
    else if (NAME.test(name) && !isRoot(name) && !seen.includes(name)) {
      kind = 'var';
      variable = seen.length;
      seen.push(name);
    }
    pieces.push({ text: piece, kind, variable });
  }
  return pieces;
}
