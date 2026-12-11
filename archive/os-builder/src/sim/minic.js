// MiniC: the subset of C that the Kernel Lab compiles, and the machine that runs it.
//
// The language: int, char, void, unsigned/long/short (all treated as 32-bit int), pointers and &, structs (by
// definition, member access, assignment), enums, typedefs, arrays (multi-dimensional), function pointers (so a
// syscall table works), casts, sizeof, if/else, while, do/while, for, break, continue, return, ?:, all integer
// operators, string and character literals, #include "file" and object-like #define. Not supported: switch, goto,
// unions, floating point, function-like macros, variadic functions you define yourself.
//
// The memory model: memory is an array of 32-bit cells, and every scalar (int, char, pointer) takes ONE cell, so
// sizeof(char) == sizeof(int) == 1 here (on real hardware they are 1 and 4 bytes). Globals and string literals live
// in the program's data segment; locals live in stack frames in memory, so &local works. The host machine decides
// what each address means (user memory through a page table, kernel memory, physical memory) via env.read/env.write.
//
// The machine: compiled code is bytecode for a small stack CPU. A context (registers + frames) is plain data, runs a
// given number of instructions at a time, and supports traps: the host can push a call to a kernel function onto a
// running context, which returns to where it was interrupted. A faulting memory access is undone, so the
// instruction can run again after the kernel fixes the fault.

export class MiniCError extends Error {
  constructor(msg, where, kind) { super(where ? `${where.file}:${where.line}: ${msg}` : msg); this.short = msg; this.where = where; this.kind = kind; }
}
/** A memory access the hardware refused. The host turns it into a page fault trap (user) or a panic (kernel). */
export class MiniCFault extends Error {
  constructor(kind, addr, write, msg) { super(msg || `${kind} at address ${addr}`); this.kind = kind; this.addr = addr; this.write = write; }
}
export const MC_FN = 0x7f000000; // function pointers are MC_FN + function number

// ------------------------------------------------------------------ preprocessor and tokens
const MC_OPS = ['...', '<<=', '>>=', '->', '++', '--', '<=', '>=', '==', '!=', '&&', '||', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<', '>>',
  '+', '-', '*', '/', '%', '<', '>', '=', '!', '&', '|', '^', '~', '?', ':', ';', ',', '.', '(', ')', '{', '}', '[', ']'];
const MC_KEYWORDS = new Set(['int', 'char', 'void', 'long', 'short', 'unsigned', 'signed', 'const', 'volatile', 'static', 'extern', 'struct', 'enum', 'typedef', 'sizeof',
  'return', 'if', 'else', 'while', 'for', 'do', 'break', 'continue', 'switch', 'case', 'goto', 'union', 'float', 'double']);
const MC_ESC = { n: 10, t: 9, r: 13, 0: 0, '\\': 92, "'": 39, '"': 34 };

function mcLex(src, file) {
  const toks = [];
  let i = 0, line = 1, bol = true;
  const err = (m) => { throw new MiniCError(m, { file, line }); };
  while (i < src.length) {
    const c = src[i];
    if (c === '\n') { line++; i++; bol = true; continue; }
    if (c === ' ' || c === '\t' || c === '\r') { i++; continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') { const e = src.indexOf('*/', i + 2); if (e < 0) err('comment never closed (missing */)'); for (let k = i; k < e; k++) if (src[k] === '\n') line++; i = e + 2; continue; }
    if (c === '#' && bol) {
      let e = i; while (e < src.length && src[e] !== '\n') e++;
      toks.push({ t: 'pp', v: src.slice(i + 1, e).replace(/\/\/.*$/, '').trim(), line, file });
      i = e; continue;
    }
    bol = false;
    if (/[0-9]/.test(c)) {
      const m = /^(0x[0-9a-fA-F]+|\d+)([uUlL]*)/.exec(src.slice(i));
      toks.push({ t: 'num', v: Number(m[1]) | 0, line, file }); i += m[0].length;
      if (/[A-Za-z_.]/.test(src[i] || '')) err('numbers must be whole numbers');
      continue;
    }
    if (/[A-Za-z_]/.test(c)) { const m = /^[A-Za-z_]\w*/.exec(src.slice(i))[0]; toks.push({ t: MC_KEYWORDS.has(m) ? 'kw' : 'id', v: m, line, file }); i += m.length; continue; }
    if (c === '"' || c === "'") {
      let j = i + 1, s = '';
      while (j < src.length && src[j] !== c) {
        if (src[j] === '\n') err(`${c === '"' ? 'string' : 'character'} not closed on this line`);
        if (src[j] === '\\') { const e = src[j + 1]; if (!(e in MC_ESC)) err(`unknown escape \\${e}`); s += String.fromCharCode(MC_ESC[e]); j += 2; } else s += src[j++];
      }
      if (j >= src.length) err('quote never closed');
      if (c === "'") { if (s.length !== 1) err("a character literal holds one character, like 'a'"); toks.push({ t: 'num', v: s.charCodeAt(0), line, file }); }
      else toks.push({ t: 'str', v: s, line, file });
      i = j + 1; continue;
    }
    const op = MC_OPS.find((o) => src.startsWith(o, i));
    if (!op) err(`unexpected character '${c}'`);
    toks.push({ t: 'op', v: op, line, file }); i += op.length;
  }
  return toks;
}

/** Tokens of `entry` with #include "x" spliced in (each file once) and #define NAME tokens expanded. */
export function mcPreprocess(files, entry) {
  const defines = new Map(), included = new Set(), out = [];
  const resolve = (name, from) => {
    const dir = from.includes('/') ? from.slice(0, from.lastIndexOf('/') + 1) : '';
    return [dir + name, name].find((n) => n in files);
  };
  const expand = (tok, hide, sink) => {
    if (tok.t === 'id' && defines.has(tok.v) && !hide.has(tok.v)) {
      const h = new Set(hide).add(tok.v);
      for (const d of defines.get(tok.v)) expand({ ...d, line: tok.line, file: tok.file }, h, sink);
    } else sink.push(tok);
  };
  const doFile = (name) => {
    if (included.has(name)) return;
    included.add(name);
    for (const tok of mcLex(files[name], name)) {
      if (tok.t !== 'pp') { expand(tok, new Set(), out); continue; }
      const where = { file: tok.file, line: tok.line };
      let m;
      if ((m = /^include\s+"([^"]+)"$/.exec(tok.v))) {
        const f = resolve(m[1], name);
        if (!f) throw new MiniCError(`#include "${m[1]}": no such file`, where);
        doFile(f);
      } else if (/^include\s+</.test(tok.v) || /^pragma\b/.test(tok.v)) { /* system headers: everything is built in */ }
      else if ((m = /^define\s+([A-Za-z_]\w*)(\(?)(.*)$/.exec(tok.v))) {
        if (m[2]) throw new MiniCError(`#define ${m[1]}(...): function-like macros are not supported; write a function instead`, where);
        defines.set(m[1], mcLex(m[3], name).map((t) => ({ ...t, line: tok.line })));
      } else throw new MiniCError(`only #include "file" and #define NAME value are supported, not #${tok.v.split(/\s/)[0]}`, where);
    }
  };
  const entries = Array.isArray(entry) ? entry : [entry];
  for (const e of entries) { if (!(e in files)) throw new MiniCError(`no such file: ${e}`); doFile(e); }
  out.push({ t: 'eof', v: '', line: out.length ? out[out.length - 1].line : 1, file: entries[entries.length - 1] });
  return { toks: out, defines };
}

// ------------------------------------------------------------------ types
const T_INT = { k: 'int', size: 1 }, T_CHAR = { k: 'char', size: 1 }, T_VOID = { k: 'void', size: 1 };
const tPtr = (to) => ({ k: 'ptr', to, size: 1 });
const tArr = (to, n, open = false) => ({ k: 'arr', to, n, open, size: n * to.size });
const tFunc = (ret, params, variadic = false) => ({ k: 'func', ret, params, variadic, size: 1 });
const isScalar = (t) => t.k === 'int' || t.k === 'char' || t.k === 'ptr';
const isInt = (t) => t.k === 'int' || t.k === 'char';
const elemSize = (t) => (t.to.k === 'void' || t.to.k === 'func' ? 1 : t.to.size);
export function mcTypeName(t) {
  if (!t) return '?';
  if (t.k === 'ptr') return t.to.k === 'func' ? 'a function pointer' : `${mcTypeName(t.to)} *`;
  if (t.k === 'arr') return `${mcTypeName(t.to)}[${t.n}]`;
  if (t.k === 'struct') return `struct ${t.name}`;
  if (t.k === 'func') return 'a function';
  return t.k;
}

// ------------------------------------------------------------------ parser
function mcParse(toks) {
  let p = 0;
  const typedefs = new Map(), structs = new Map(), enums = new Map();
  const peek = (k = 0) => toks[Math.min(p + k, toks.length - 1)];
  const where = (t = peek()) => ({ file: t.file, line: t.line });
  const err = (m, t) => { throw new MiniCError(m, where(t)); };
  const is = (v, k = 0) => { const t = peek(k); return (t.t === 'op' || t.t === 'kw') && t.v === v; };
  const found = (t) => (t.t === 'eof' ? 'the end of the file' : `'${t.t === 'str' ? `"${t.v}"` : t.v}'`);
  const eat = (v) => { if (is(v)) return toks[p++]; const t = peek(); return err(`expected '${v}'${v === ';' ? ' at the end of this line' : ''} but found ${found(t)}`, v === ';' && p > 0 ? toks[p - 1] : t); };
  const ident = () => { const t = peek(); if (t.t !== 'id') err(`expected a name but found ${found(t)}`); p++; return t.v; };
  const BASE = new Set(['int', 'char', 'void', 'long', 'short', 'unsigned', 'signed', 'const', 'volatile', 'static', 'extern', 'struct', 'enum', 'typedef']);
  const isTypeStart = (k = 0) => { const t = peek(k); return (t.t === 'kw' && BASE.has(t.v)) || (t.t === 'id' && typedefs.has(t.v)); };

  function constExpr() { const at = peek(); const e = cond(); const v = constEval(e); if (v == null) err('this must be a constant number', at); return v; }
  function constEval(e) {
    switch (e.k) {
      case 'num': return e.v;
      case 'un': { const v = constEval(e.e); return v == null ? null : e.op === '-' ? -v : e.op === '~' ? ~v : e.op === '!' ? (v ? 0 : 1) : v; }
      case 'bin': { const a = constEval(e.a), b = constEval(e.b); if (a == null || b == null) return null; try { return mcBinop(e.op, a, b, null); } catch { return null; } }
      case 'sizeofT': return e.type.size;
      case 'cast': return constEval(e.e);
      case 'cond': { const c = constEval(e.c); return c == null ? null : constEval(c ? e.a : e.b); }
      default: return null;
    }
  }

  function specifiers() {
    let base = null, isTypedef = false, isExtern = false;
    for (;;) {
      const t = peek();
      if (t.t === 'kw' && ['const', 'volatile', 'static', 'unsigned', 'signed'].includes(t.v)) { p++; if (!base && (t.v === 'unsigned' || t.v === 'signed')) base = T_INT; continue; }
      if (t.t === 'kw' && t.v === 'extern') { p++; isExtern = true; continue; }
      if (t.t === 'kw' && t.v === 'typedef') { p++; isTypedef = true; continue; }
      if (t.t === 'kw' && (t.v === 'int' || t.v === 'long' || t.v === 'short')) { p++; base = T_INT; continue; }
      if (t.t === 'kw' && t.v === 'char') { p++; base = T_CHAR; continue; }
      if (t.t === 'kw' && t.v === 'void') { p++; base = T_VOID; continue; }
      if (t.t === 'kw' && ['float', 'double', 'union'].includes(t.v)) err(`${t.v} is not supported in this C subset`);
      if (t.t === 'kw' && t.v === 'struct') { p++; base = structSpec(); continue; }
      if (t.t === 'kw' && t.v === 'enum') { p++; enumSpec(); base = T_INT; continue; }
      if (t.t === 'id' && typedefs.has(t.v) && !base) { p++; base = typedefs.get(t.v); continue; }
      break;
    }
    if (!base) err(`expected a type but found ${found(peek())}`);
    return { type: base, typedef: isTypedef, extern: isExtern };
  }
  function structSpec() {
    const at = peek();
    const name = peek().t === 'id' ? ident() : `anonymous${p}`;
    let st = structs.get(name);
    if (!st) { st = { k: 'struct', name, fields: null, size: 0 }; structs.set(name, st); }
    if (is('{')) {
      if (st.fields) err(`struct ${name} is defined twice`, at);
      p++;
      const fields = [];
      let off = 0;
      while (!is('}')) {
        const sp = specifiers();
        do {
          const d = declarator();
          const ft = d.wrap(sp.type);
          if (!d.name) err('a struct field needs a name');
          if (ft.k === 'struct' && !ft.fields) err(`struct ${ft.name} is used before it is defined (a pointer to it is fine)`);
          if (ft.k === 'func') err('a struct cannot hold a function (a function pointer is fine)');
          if (fields.some((f) => f.name === d.name)) err(`struct ${name} has two fields called ${d.name}`);
          fields.push({ name: d.name, type: ft, off });
          off += ft.size;
        } while (is(',') && ++p);
        eat(';');
      }
      eat('}');
      st.fields = fields; st.size = off;
    }
    return st;
  }
  function enumSpec() {
    if (peek().t === 'id') ident();
    if (!is('{')) return;
    p++;
    let v = 0;
    while (!is('}')) { const n = ident(); if (is('=')) { p++; v = constExpr(); } enums.set(n, v++); if (!is('}')) eat(','); }
    eat('}');
  }
  /** A declarator: returns { name, wrap(baseType) -> type, params (of the function being defined, if any) }. */
  function declarator(abstract = false) {
    let ptrs = 0;
    while (is('*') || is('const') || is('volatile')) { if (is('*')) ptrs++; p++; }
    let inner = null, name = null;
    if (is('(') && (is('*', 1) || (is('(', 1)))) { p++; inner = declarator(abstract); eat(')'); }
    else if (peek().t === 'id' && !(abstract && typedefs.has(peek().v))) name = ident();
    const suffixes = [];
    let params = null;
    for (;;) {
      if (is('[')) { p++; if (is(']')) { p++; suffixes.push({ arr: null }); } else { const n = constExpr(); if (n < 1) err('an array needs a size of at least 1'); eat(']'); suffixes.push({ arr: n }); } }
      else if (is('(')) { p++; const pl = paramList(); suffixes.push({ fn: pl }); if (!params) params = pl; }
      else break;
    }
    const wrap = (t) => {
      for (let i = 0; i < ptrs; i++) t = tPtr(t);
      for (let i = suffixes.length - 1; i >= 0; i--) { const s = suffixes[i]; t = s.fn ? tFunc(t, s.fn.list.map((x) => x.type), s.fn.variadic) : tArr(t, s.arr ?? 0, s.arr == null); }
      return inner ? inner.wrap(t) : t;
    };
    return { name: inner ? inner.name : name, wrap, params: inner ? inner.params : params };
  }
  function paramList() {
    const list = [];
    let variadic = false;
    if (is('void') && is(')', 1)) { p += 2; return { list, variadic }; }
    while (!is(')')) {
      if (is('...')) { p++; variadic = true; break; }
      const sp = specifiers();
      const d = declarator(true);
      let t = d.wrap(sp.type);
      if (t.k === 'arr') t = tPtr(t.to); // an array parameter is a pointer
      if (t.k === 'func') t = tPtr(t);
      list.push({ name: d.name, type: t });
      if (!is(')')) eat(',');
    }
    eat(')');
    return { list, variadic };
  }
  function typeName() { const sp = specifiers(); const d = declarator(true); if (d.name) err('a type name here cannot have a variable name'); return d.wrap(sp.type); }

  function initializer() {
    if (!is('{')) return assign();
    const at = where(); p++;
    const items = [];
    while (!is('}')) {
      let index = null;
      if (is('[')) { p++; index = constExpr(); eat(']'); if (is('=')) p++; }
      items.push({ index, e: initializer() });
      if (!is('}')) eat(',');
    }
    eat('}');
    return { k: 'list', items, at };
  }

  // ---- statements
  function block() { const at = where(); eat('{'); const body = []; while (!is('}')) { if (peek().t === 'eof') err('missing } at the end of a block'); body.push(stmt()); } eat('}'); return { k: 'block', body, at }; }
  function localDecl() {
    const at = where(), sp = specifiers();
    if (sp.typedef) err('typedef inside a function is not supported here');
    const vars = [];
    if (is(';')) return { k: 'decl', vars, at };
    do {
      const vat = where();
      const d = declarator();
      if (!d.name) err('a variable needs a name');
      const init = is('=') ? (p++, initializer()) : null;
      vars.push({ name: d.name, type: d.wrap(sp.type), init, at: vat });
    } while (is(',') && ++p);
    return { k: 'decl', vars, at };
  }
  function stmt() {
    const t = peek(), at = where(t);
    if (is('{')) return block();
    if (is(';')) { p++; return { k: 'empty', at }; }
    if (isTypeStart()) { const d = localDecl(); eat(';'); return d; }
    if (is('if')) { p++; eat('('); const c = expr(); eat(')'); const th = stmt(); let el = null; if (is('else')) { p++; el = stmt(); } return { k: 'if', c, th, el, at }; }
    if (is('while')) { p++; eat('('); const c = expr(); eat(')'); return { k: 'while', c, body: stmt(), at }; }
    if (is('do')) { p++; const body = stmt(); eat('while'); eat('('); const c = expr(); eat(')'); eat(';'); return { k: 'do', c, body, at }; }
    if (is('for')) {
      p++; eat('(');
      const init = is(';') ? null : isTypeStart() ? localDecl() : { k: 'expr', e: expr(), at };
      eat(';');
      const c = is(';') ? null : expr(); eat(';');
      const step = is(')') ? null : expr(); eat(')');
      return { k: 'for', init, c, step, body: stmt(), at };
    }
    if (is('return')) { p++; const e = is(';') ? null : expr(); eat(';'); return { k: 'return', e, at }; }
    if (is('break')) { p++; eat(';'); return { k: 'break', at }; }
    if (is('continue')) { p++; eat(';'); return { k: 'continue', at }; }
    if (is('switch') || is('goto') || is('case')) err(`${t.v} is not supported in this C subset; use if / else if`);
    const e = expr();
    eat(';');
    return { k: 'expr', e, at };
  }

  // ---- expressions
  const expr = () => { let e = assign(); while (is(',')) { const at = where(); p++; e = { k: 'comma', a: e, b: assign(), at }; } return e; };
  const ASSIGN = ['=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>='];
  function assign() {
    const at = where(), lhs = cond();
    if (peek().t === 'op' && ASSIGN.includes(peek().v)) { const op = toks[p++].v; return { k: 'assign', op, lhs, rhs: assign(), at }; }
    return lhs;
  }
  function cond() { const at = where(), c = binary(0); if (is('?')) { p++; const a = expr(); eat(':'); return { k: 'cond', c, a, b: cond(), at }; } return c; }
  const LEVELS = [['||'], ['&&'], ['|'], ['^'], ['&'], ['==', '!='], ['<', '>', '<=', '>='], ['<<', '>>'], ['+', '-'], ['*', '/', '%']];
  function binary(lv) {
    if (lv >= LEVELS.length) return unary();
    let a = binary(lv + 1);
    while (peek().t === 'op' && LEVELS[lv].includes(peek().v)) { const t = toks[p++]; a = { k: 'bin', op: t.v, a, b: binary(lv + 1), at: where(t) }; }
    return a;
  }
  function unary() {
    const t = peek(), at = where(t);
    if (t.t === 'op' && ['!', '-', '+', '~'].includes(t.v)) { p++; return { k: 'un', op: t.v, e: unary(), at }; }
    if (t.t === 'op' && (t.v === '++' || t.v === '--')) { p++; return { k: 'inc', d: t.v === '++' ? 1 : -1, post: false, e: unary(), at }; }
    if (t.t === 'op' && t.v === '&') { p++; return { k: 'addr', e: unary(), at }; }
    if (t.t === 'op' && t.v === '*') { p++; return { k: 'deref', e: unary(), at }; }
    if (is('sizeof')) {
      p++;
      if (is('(') && isTypeStart(1)) { p++; const ty = typeName(); eat(')'); return { k: 'sizeofT', type: ty, at }; }
      return { k: 'sizeofE', e: unary(), at };
    }
    if (is('(') && isTypeStart(1)) { p++; const ty = typeName(); eat(')'); return { k: 'cast', type: ty, e: unary(), at }; }
    return postfix(primary());
  }
  function postfix(e) {
    for (;;) {
      const t = peek(), at = where(t);
      if (is('[')) { p++; const i = expr(); eat(']'); e = { k: 'index', a: e, i, at }; }
      else if (is('(')) { p++; const args = []; while (!is(')')) { args.push(assign()); if (!is(')')) eat(','); } eat(')'); e = { k: 'call', callee: e, args, at }; }
      else if (is('.') || is('->')) { const arrow = is('->'); p++; e = { k: 'member', o: e, f: ident(), arrow, at }; }
      else if (is('++') || is('--')) { p++; e = { k: 'inc', d: t.v === '++' ? 1 : -1, post: true, e, at }; }
      else return e;
    }
  }
  function primary() {
    const t = peek(), at = where(t);
    if (t.t === 'num') { p++; return { k: 'num', v: t.v, at }; }
    if (t.t === 'str') { p++; let v = t.v; while (peek().t === 'str') v += toks[p++].v; return { k: 'str', v, at }; }
    if (t.t === 'id') { p++; if (enums.has(t.v)) return { k: 'num', v: enums.get(t.v), at }; return { k: 'id', name: t.v, at }; }
    if (is('(')) { p++; const e = expr(); eat(')'); return e; }
    return err(t.t === 'eof' ? 'the file ended in the middle of an expression' : `unexpected ${found(t)}`);
  }

  // ---- top level
  const decls = [];
  while (peek().t !== 'eof') {
    const start = peek();
    if (is(';')) { p++; continue; }
    const sp = specifiers();
    if (is(';')) { p++; continue; } // a struct or enum definition on its own
    let isFuncDef = false;
    do {
      const d = declarator();
      const type = d.wrap(sp.type);
      if (!d.name) err('a declaration needs a name', start);
      if (sp.typedef) { typedefs.set(d.name, type); continue; }
      if (type.k === 'func') {
        if (is('{')) {
          const params = d.params ? d.params.list : [];
          if (params.some((x) => !x.name)) err(`every parameter of ${d.name}() needs a name`);
          decls.push({ k: 'func', name: d.name, type, params, body: block(), at: where(start) });
          isFuncDef = true;
          break;
        }
        decls.push({ k: 'proto', name: d.name, type, at: where(start) });
        continue;
      }
      const init = is('=') ? (p++, initializer()) : null;
      decls.push({ k: 'global', name: d.name, type, init, extern: sp.extern, at: where(start) });
    } while (is(',') && ++p);
    if (!isFuncDef) eat(';');
  }
  return { decls, structs, enums, typedefs };
}

// ------------------------------------------------------------------ compiler
/**
 * Compile `entry` (with its includes) to a program. opts: { dataBase (address of the data segment), host: Set of
 * names the host provides (library and hardware helpers), syscalls: Map name -> number (user programs: calls to
 * these become a trap into the kernel), reserve (cells kept unused at the start of the data segment), printfBuffer
 * (cells to reserve for the library's printf) }.
 */
export function mcCompile(files, entry, opts = {}) {
  const { toks, defines } = mcPreprocess(files, entry);
  const ast = mcParse(toks);
  const dataBase = opts.dataBase ?? 0, host = opts.host || new Set(), syscalls = opts.syscalls || new Map();
  const funcs = [], fidx = {}, globals = new Map(), image = [];
  let dataTop = opts.reserve || 0;
  for (let i = 0; i < dataTop; i++) image[i] = 0;
  const alloc = (n) => { const a = dataTop; dataTop += Math.max(1, n); for (let i = image.length; i < dataTop; i++) image[i] = 0; return dataBase + a; };
  const strings = new Map();
  const strAddr = (s) => { if (strings.has(s)) return strings.get(s); const a = alloc(s.length + 1); for (let i = 0; i < s.length; i++) image[a - dataBase + i] = s.charCodeAt(i); strings.set(s, a); return a; };
  const protos = new Map();
  for (const d of ast.decls) {
    if (d.k === 'proto') { if (!protos.has(d.name)) protos.set(d.name, d.type); }
    else if (d.k === 'func') {
      if (d.name in fidx) throw new MiniCError(`${d.name}() is defined twice`, d.at);
      fidx[d.name] = funcs.length;
      funcs.push({ name: d.name, type: d.type, nparams: d.params.length, frameSize: 0, code: [], at: d.at });
    }
  }
  for (const d of ast.decls) {
    if (d.k !== 'global') continue;
    let t = d.type;
    if (t.k === 'arr' && t.open) {
      if (!d.init) { if (d.extern) { if (!globals.has(d.name)) globals.set(d.name, { type: t, extern: true, at: d.at }); continue; } throw new MiniCError(`${d.name}[] needs a size or an initializer`, d.at); }
      const n = d.init.k === 'str' ? d.init.v.length + 1 : d.init.k === 'list' ? d.init.items.reduce((m, it, i) => Math.max(m, (it.index ?? i) + 1), 0) : 0;
      t = tArr(t.to, Math.max(1, n));
    }
    const prev = globals.get(d.name);
    if (prev) {
      if (d.extern) continue;
      if (prev.extern) { globals.set(d.name, { type: t, addr: alloc(t.size), init: d.init, at: d.at }); continue; }
      throw new MiniCError(`${d.name} is defined twice`, d.at);
    }
    if (t.k === 'struct' && !t.fields) throw new MiniCError(`struct ${t.name} is not defined`, d.at);
    globals.set(d.name, d.extern ? { type: t, extern: true, at: d.at } : { type: t, addr: alloc(t.size), init: d.init, at: d.at });
  }
  const printfBuf = opts.printfBuffer ? alloc(opts.printfBuffer) : null;

  function genFunction(fn, d) {
    const code = fn.code, scopes = [new Map()], loops = [];
    let frame = 0;
    const emit = (op, a, b, at) => { code.push([op, a, b, at]); return code.length - 1; };
    const declare = (name, type, at) => {
      if (scopes[scopes.length - 1].has(name)) throw new MiniCError(`${name} is declared twice in the same block`, at);
      if (type.k === 'struct' && !type.fields) throw new MiniCError(`struct ${type.name} is not defined`, at);
      if (type.k === 'void') throw new MiniCError(`${name} cannot have type void`, at);
      const off = frame; frame += Math.max(1, type.size);
      scopes[scopes.length - 1].set(name, { off, type });
      return off;
    };
    const local = (name) => { for (let i = scopes.length - 1; i >= 0; i--) if (scopes[i].has(name)) return scopes[i].get(name); return null; };
    if (d) d.params.forEach((prm) => declare(prm.name, prm.type, d.at));
    const typeErr = (m, at) => { throw new MiniCError(m, at); };
    const dry = (f) => { const n = code.length; const t = f(); code.length = n; return t; };
    const isFuncName = (n) => !local(n) && !globals.has(n) && n in fidx;

    function genAddr(e) {
      switch (e.k) {
        case 'id': {
          const l = local(e.name);
          if (l) { emit('LEA', l.off, null, e.at); return l.type; }
          const g = globals.get(e.name);
          if (g) { if (g.extern) typeErr(`${e.name} is declared extern but no file defines it`, e.at); emit('CONST', g.addr, null, e.at); return g.type; }
          return typeErr(e.name in fidx || protos.has(e.name) ? `${e.name} is a function, not a variable` : `${e.name} is not declared`, e.at);
        }
        case 'deref': {
          const t = genVal(e.e);
          if (t.k !== 'ptr') typeErr(`* needs a pointer, but this is ${mcTypeName(t)}`, e.at);
          if (t.to.k === 'void') typeErr('cannot use * on a void pointer; cast it to a real pointer type first', e.at);
          return t.to;
        }
        case 'index': {
          const ta = genVal(e.a);
          if (ta.k !== 'ptr') typeErr(`[] needs an array or a pointer, but this is ${mcTypeName(ta)}`, e.at);
          const ti = genVal(e.i);
          if (!isInt(ti)) typeErr('an array index must be a number', e.at);
          const sz = elemSize(ta);
          if (sz !== 1) { emit('CONST', sz, null, e.at); emit('BIN', '*', null, e.at); }
          emit('BIN', '+', null, e.at);
          return ta.to;
        }
        case 'member': {
          let st;
          if (e.arrow) { const t = genVal(e.o); if (t.k !== 'ptr' || t.to.k !== 'struct') typeErr(`-> needs a pointer to a struct, but this is ${mcTypeName(t)}`, e.at); st = t.to; }
          else { const t = genAddr(e.o); if (t.k !== 'struct') typeErr(`. needs a struct, but this is ${mcTypeName(t)}${t.k === 'ptr' ? ' (use -> with a pointer)' : ''}`, e.at); st = t; }
          if (!st.fields) typeErr(`struct ${st.name} is not defined`, e.at);
          const f = st.fields.find((x) => x.name === e.f);
          if (!f) typeErr(`struct ${st.name} has no field '${e.f}' (it has: ${st.fields.map((x) => x.name).join(', ')})`, e.at);
          if (f.off) { emit('CONST', f.off, null, e.at); emit('BIN', '+', null, e.at); }
          return f.type;
        }
        case 'str': emit('CONST', strAddr(e.v), null, e.at); return tArr(T_CHAR, e.v.length + 1);
        default: return typeErr('this is not something you can assign to or take the address of', e.at);
      }
    }
    function loadVal(t, at) { // the value of an object whose address is on the stack
      if (t.k === 'arr') return tPtr(t.to); // arrays turn into a pointer to their first element
      if (t.k === 'struct') return t; // a struct "value" stays as its address (for struct assignment)
      if (t.k === 'func') return tPtr(t);
      emit('LOAD', null, null, at);
      return t;
    }
    function genVal(e) {
      switch (e.k) {
        case 'num': emit('CONST', e.v, null, e.at); return T_INT;
        case 'str': emit('CONST', strAddr(e.v), null, e.at); return tPtr(T_CHAR);
        case 'id':
          if (isFuncName(e.name)) { emit('CONST', MC_FN + fidx[e.name], null, e.at); return tPtr(funcs[fidx[e.name]].type); }
          if (!local(e.name) && !globals.has(e.name)) {
            if (e.name === 'NULL') { emit('CONST', 0, null, e.at); return tPtr(T_VOID); }
            if (protos.has(e.name)) typeErr(`${e.name}() is declared but no file defines it`, e.at);
          }
          return loadVal(genAddr(e), e.at);
        case 'deref': case 'index': case 'member': return loadVal(genAddr(e), e.at);
        case 'addr': if (e.e.k === 'id' && isFuncName(e.e.name)) return genVal(e.e); return tPtr(genAddr(e.e));
        case 'comma': genVal(e.a); emit('POP', null, null, e.at); return genVal(e.b);
        case 'cast': { const t = genVal(e.e); if (t.k === 'struct') typeErr('cannot cast a struct', e.at); if (e.type.k === 'char') { emit('CONST', 255, null, e.at); emit('BIN', '&', null, e.at); } return e.type.k === 'void' ? T_VOID : e.type; }
        case 'sizeofT': emit('CONST', e.type.size, null, e.at); return T_INT;
        case 'sizeofE': { const t = dry(() => (['id', 'index', 'member', 'deref', 'str'].includes(e.e.k) && !(e.e.k === 'id' && isFuncName(e.e.name)) ? genAddr(e.e) : genVal(e.e))); emit('CONST', t.size, null, e.at); return T_INT; }
        case 'un': {
          const t = genVal(e.e);
          if (t.k === 'struct') typeErr(`'${e.op}' cannot be used on a struct`, e.at);
          if (e.op !== '+') emit('UN', e.op, null, e.at);
          return e.op === '!' ? T_INT : t;
        }
        case 'inc': {
          const t = genAddr(e.e);
          if (!isScalar(t)) typeErr(`++ and -- need a number or a pointer, not ${mcTypeName(t)}`, e.at);
          emit('INC', e.d * (t.k === 'ptr' ? elemSize(t) : 1), e.post, e.at);
          return t;
        }
        case 'cond': { genVal(e.c); const j = emit('JZ', 0, null, e.at); const t = genVal(e.a); const k = emit('JMP', 0, null, e.at); code[j][1] = code.length; genVal(e.b); code[k][1] = code.length; return t; }
        case 'bin': return genBin(e);
        case 'assign': {
          const t = genAddr(e.lhs);
          if (t.k === 'arr') typeErr('you cannot assign to a whole array; copy it element by element', e.at);
          if (t.k === 'struct') {
            if (e.op !== '=') typeErr(`${e.op} does not work on structs`, e.at);
            const r = genVal(e.rhs);
            if (r.k !== 'struct' || r.name !== t.name) typeErr(`cannot assign ${mcTypeName(r)} to ${mcTypeName(t)}`, e.at);
            emit('MEMCPY', t.size, null, e.at);
            return t;
          }
          if (e.op === '=') { const r = genVal(e.rhs); if (r.k === 'struct') typeErr(`cannot assign a struct to ${mcTypeName(t)}`, e.at); emit('STORE', null, null, e.at); return t; }
          emit('DUP', null, null, e.at); emit('LOAD', null, null, e.at);
          const r = genVal(e.rhs);
          const op = e.op.slice(0, -1);
          if (t.k === 'ptr' && (op === '+' || op === '-') && isInt(r) && elemSize(t) !== 1) { emit('CONST', elemSize(t), null, e.at); emit('BIN', '*', null, e.at); }
          emit('BIN', op, null, e.at);
          emit('STORE', null, null, e.at);
          return t;
        }
        case 'call': return genCall(e);
        default: return typeErr(`cannot compile ${e.k}`, e.at);
      }
    }
    function genBin(e) {
      const op = e.op;
      if (op === '&&' || op === '||') {
        genVal(e.a); const j1 = emit(op === '&&' ? 'JZ' : 'JNZ', 0, null, e.at); genVal(e.b); const j2 = emit(op === '&&' ? 'JZ' : 'JNZ', 0, null, e.at);
        emit('CONST', op === '&&' ? 1 : 0, null, e.at); const k = emit('JMP', 0, null, e.at);
        code[j1][1] = code[j2][1] = code.length; emit('CONST', op === '&&' ? 0 : 1, null, e.at); code[k][1] = code.length;
        return T_INT;
      }
      const ta = genVal(e.a);
      const n0 = code.length;
      const tb = genVal(e.b);
      if (ta.k === 'struct' || tb.k === 'struct') typeErr(`'${op}' cannot be used on a struct`, e.at);
      if (op === '+' || op === '-') {
        if (ta.k === 'ptr' && isInt(tb)) { if (elemSize(ta) !== 1) { emit('CONST', elemSize(ta), null, e.at); emit('BIN', '*', null, e.at); } emit('BIN', op, null, e.at); return ta; }
        if (op === '+' && isInt(ta) && tb.k === 'ptr') {
          if (elemSize(tb) !== 1) { const moved = code.splice(n0); emit('CONST', elemSize(tb), null, e.at); emit('BIN', '*', null, e.at); code.push(...moved); }
          emit('BIN', '+', null, e.at); return tb;
        }
        if (op === '-' && ta.k === 'ptr' && tb.k === 'ptr') { emit('BIN', '-', null, e.at); if (elemSize(ta) !== 1) { emit('CONST', elemSize(ta), null, e.at); emit('BIN', '/', null, e.at); } return T_INT; }
      }
      emit('BIN', op, null, e.at);
      return T_INT;
    }
    function genCall(e) {
      const c = e.callee;
      const pushArgs = () => e.args.forEach((a) => { const t = genVal(a); if (t.k === 'struct') typeErr('passing a struct by value is not supported; pass a pointer to it', a.at); });
      if (c.k === 'id' && !local(c.name) && !globals.has(c.name)) {
        if (c.name in fidx) {
          const f = funcs[fidx[c.name]];
          if (!f.type.variadic && f.nparams !== e.args.length) typeErr(`${c.name}() takes ${f.nparams} argument${f.nparams === 1 ? '' : 's'}, but this call gives ${e.args.length}`, e.at);
          pushArgs();
          emit('CALL', fidx[c.name], e.args.length, e.at);
          return f.type.ret;
        }
        const proto = protos.get(c.name);
        if (host.has(c.name)) { pushArgs(); emit('CALLH', c.name, e.args.length, e.at); return proto ? proto.ret : T_INT; }
        if (syscalls.has(c.name)) { pushArgs(); emit('ECALL', syscalls.get(c.name), e.args.length, e.at); return proto ? proto.ret : T_INT; }
        if (proto) typeErr(`undefined reference to '${c.name}': it is declared, but no file defines it`, e.at);
        return typeErr(`undefined reference to '${c.name}'${opts.syscalls ? ` (it is not a library function, and kernel/syscall.h has no SYS_${c.name})` : ''}`, e.at);
      }
      pushArgs();
      const t = genVal(c);
      if (!(t.k === 'ptr' && t.to.k === 'func')) typeErr(`this is not a function: it is ${mcTypeName(t)}`, e.at);
      emit('CALLP', e.args.length, null, e.at);
      return t.to.ret;
    }
    function initStore(addrFn, type, init, at) {
      if (init.k === 'list') {
        if (type.k === 'arr') {
          init.items.forEach((it, i) => {
            const idx = it.index ?? i;
            if (idx >= type.n) throw new MiniCError(`too many initializers for an array of ${type.n}`, at);
            initStore(() => { addrFn(); if (idx) { emit('CONST', idx * type.to.size, null, at); emit('BIN', '+', null, at); } }, type.to, it.e, at);
          });
          return;
        }
        if (type.k === 'struct') {
          init.items.forEach((it, i) => {
            const f = type.fields[i];
            if (!f) throw new MiniCError(`too many initializers for struct ${type.name}`, at);
            initStore(() => { addrFn(); if (f.off) { emit('CONST', f.off, null, at); emit('BIN', '+', null, at); } }, f.type, it.e, at);
          });
          return;
        }
        throw new MiniCError('{ ... } can only initialize an array or a struct', at);
      }
      if (init.k === 'str' && type.k === 'arr') {
        if (init.v.length + 1 > type.n) throw new MiniCError(`the string needs ${init.v.length + 1} chars but the array holds ${type.n}`, at);
        [...init.v, '\0'].forEach((ch, i) => { addrFn(); if (i) { emit('CONST', i, null, at); emit('BIN', '+', null, at); } emit('CONST', ch.charCodeAt(0), null, at); emit('STORE', null, null, at); emit('POP', null, null, at); });
        return;
      }
      if (type.k === 'arr' || type.k === 'struct') throw new MiniCError(`initialize ${mcTypeName(type)} with { ... }`, at);
      addrFn(); const r = genVal(init); if (r.k === 'struct') throw new MiniCError('cannot initialize with a struct', at);
      emit('STORE', null, null, at); emit('POP', null, null, at);
    }
    function st(s) {
      switch (s.k) {
        case 'block': scopes.push(new Map()); s.body.forEach(st); scopes.pop(); break;
        case 'empty': break;
        case 'decl':
          for (const v of s.vars) {
            let t = v.type;
            if (t.k === 'arr' && t.open) { if (!v.init) throw new MiniCError(`${v.name}[] needs a size`, v.at); t = tArr(t.to, v.init.k === 'str' ? v.init.v.length + 1 : v.init.items.length); }
            if (t.k === 'func') throw new MiniCError('functions cannot be declared inside a function', v.at);
            const off = declare(v.name, t, v.at);
            if (v.init) initStore(() => emit('LEA', off, null, v.at), t, v.init, v.at);
          }
          break;
        case 'expr': genVal(s.e); emit('POP', null, null, s.at); break;
        case 'if': { genVal(s.c); const j = emit('JZ', 0, null, s.at); st(s.th); if (s.el) { const k = emit('JMP', 0, null, s.at); code[j][1] = code.length; st(s.el); code[k][1] = code.length; } else code[j][1] = code.length; break; }
        case 'while': case 'do': case 'for': {
          scopes.push(new Map());
          if (s.k === 'for' && s.init) st(s.init);
          const loop = { brk: [], cont: [] };
          const top = code.length;
          if (s.k === 'do') { loops.push(loop); st(s.body); loops.pop(); const c = code.length; loop.cont.forEach((j) => { code[j][1] = c; }); genVal(s.c); emit('JNZ', top, null, s.at); }
          else {
            let jz = null;
            if (s.c) { genVal(s.c); jz = emit('JZ', 0, null, s.at); }
            loops.push(loop); st(s.body); loops.pop();
            const c = code.length; loop.cont.forEach((j) => { code[j][1] = c; });
            if (s.k === 'for' && s.step) { genVal(s.step); emit('POP', null, null, s.at); }
            emit('JMP', top, null, s.at);
            if (jz != null) code[jz][1] = code.length;
          }
          loop.brk.forEach((j) => { code[j][1] = code.length; });
          scopes.pop();
          break;
        }
        case 'break': if (!loops.length) throw new MiniCError('break outside a loop', s.at); loops[loops.length - 1].brk.push(emit('JMP', 0, null, s.at)); break;
        case 'continue': if (!loops.length) throw new MiniCError('continue outside a loop', s.at); loops[loops.length - 1].cont.push(emit('JMP', 0, null, s.at)); break;
        case 'return':
          if (s.e) { const t = genVal(s.e); if (t.k === 'struct') throw new MiniCError('returning a struct is not supported; return a pointer', s.at); } else emit('CONST', 0, null, s.at);
          emit('RET', null, null, s.at); break;
        default: throw new MiniCError(`cannot compile ${s.k}`, s.at);
      }
    }
    if (d) { st(d.body); emit('CONST', 0, null, d.at); emit('RET', null, null, d.at); }
    else {
      for (const g of globals.values()) if (g.init && !g.extern) initStore(() => emit('CONST', g.addr, null, g.at), g.type, g.init, g.at);
      emit('CONST', 0, null, null); emit('RET', null, null, null);
    }
    fn.frameSize = frame;
  }
  ast.decls.filter((d) => d.k === 'func').forEach((d) => genFunction(funcs[fidx[d.name]], d));
  const init = { name: '__init', type: tFunc(T_VOID, []), nparams: 0, frameSize: 0, code: [] };
  genFunction(init, null);
  const outGlobals = new Map([...globals].filter(([, g]) => !g.extern).map(([n, g]) => [n, { addr: g.addr, type: g.type }]));
  const numDefines = new Map([...defines].filter(([, v]) => v.length === 1 && v[0].t === 'num').map(([k, v]) => [k, v[0].v]));
  return { funcs, fidx, init, globals: outGlobals, structs: ast.structs, enums: ast.enums, defines: numDefines, dataBase, dataSize: dataTop, image, printfBuf };
}

// ------------------------------------------------------------------ the machine
const mcInt32 = (x) => x | 0;
export function mcBinop(op, a, b, at) {
  switch (op) {
    case '+': return mcInt32(a + b); case '-': return mcInt32(a - b); case '*': return Math.imul(a, b);
    case '/': if (b === 0) throw new MiniCError('divide by zero', at, 'div0'); return mcInt32(Math.trunc(a / b));
    case '%': if (b === 0) throw new MiniCError('divide by zero', at, 'div0'); return mcInt32(a % b);
    case '==': return a === b ? 1 : 0; case '!=': return a !== b ? 1 : 0;
    case '<': return a < b ? 1 : 0; case '>': return a > b ? 1 : 0; case '<=': return a <= b ? 1 : 0; case '>=': return a >= b ? 1 : 0;
    case '&': return a & b; case '|': return a | b; case '^': return a ^ b; case '<<': return a << b; case '>>': return a >> b;
    default: throw new MiniCError(`unknown operator ${op}`, at);
  }
}

/** An empty context. sp: top of its stack; stackLo: the lowest address the stack may reach. */
export function mcNewContext({ sp, stackLo }) { return { frames: [], stack: [], sp, stackLo, steps: 0 }; }

/**
 * Push a call to function `fi` of program `pg` ('k' or 'u') with `args`. kernel: the frame runs in kernel mode.
 * trap: set for a trap frame (the host pushed it; when it returns, env.trapReturn decides what the interrupted code
 * sees). switchTo: { sp, stackLo } to move to another stack first (user -> kernel stack). Writes the arguments into the
 * new frame through env, which may throw a MiniCFault.
 */
export function mcPushCall(ctx, progs, pg, fi, args, kernel, env, trap = null, switchTo = null) {
  const prog = progs[pg];
  const f = fi === -1 ? prog.init : prog.funcs[fi];
  const savedSp = ctx.sp, savedLo = ctx.stackLo;
  const sp = switchTo ? switchTo.sp : ctx.sp, lo = switchTo ? switchTo.stackLo : ctx.stackLo;
  const fp = sp - Math.max(f.frameSize, args.length);
  if (fp < lo) throw new MiniCFault(kernel ? 'kstack' : 'stack', fp, true, kernel ? 'kernel stack overflow' : 'stack overflow');
  args.forEach((a, i) => env.write(ctx, fp + i, a, kernel));
  ctx.frames.push({ pg, f: fi, pc: 0, fp, kernel, trap, savedSp, savedLo });
  ctx.sp = fp; ctx.stackLo = lo;
}

/**
 * Run up to `budget` instructions. progs: { k, u }. env: read(ctx, addr, kernel), write(ctx, addr, v, kernel),
 * call(name, args, ctx, at, kernel) -> { value } | { switch } | { ecall: { num, args } }, ecall(ctx, num, args, at),
 * trapReturn(ctx, frame) -> a value to push for the interrupted code, or undefined.
 * Returns { status: 'running'|'switch'|'done'|'fault'|'error', used, value, fault, error, kernel }.
 */
export function mcRun(ctx, budget, progs, env) {
  let used = 0, at = null, fr = null, pc0 = 0;
  try {
    while (used < budget) {
      fr = ctx.frames[ctx.frames.length - 1];
      if (!fr) return { status: 'done', used, value: 0 };
      const prog = progs[fr.pg];
      const fn = fr.f === -1 ? prog.init : prog.funcs[fr.f];
      pc0 = fr.pc;
      const ins = fn.code[fr.pc++];
      used++; ctx.steps++;
      const [op, a, b] = ins; at = ins[3];
      const S = ctx.stack, K = fr.kernel;
      switch (op) {
        case 'CONST': S.push(a); break;
        case 'LEA': S.push(fr.fp + a); break;
        case 'LOAD': S[S.length - 1] = env.read(ctx, S[S.length - 1], K); break;
        case 'STORE': { const v = S[S.length - 1]; env.write(ctx, S[S.length - 2], v, K); S.length -= 2; S.push(v); break; }
        case 'MEMCPY': { const src = S[S.length - 1], dst = S[S.length - 2]; for (let i = 0; i < a; i++) env.write(ctx, dst + i, env.read(ctx, src + i, K), K); S.pop(); break; }
        case 'INC': { const ad = S[S.length - 1], old = env.read(ctx, ad, K), nv = mcInt32(old + a); env.write(ctx, ad, nv, K); S[S.length - 1] = b ? old : nv; break; }
        case 'DUP': S.push(S[S.length - 1]); break;
        case 'POP': S.pop(); break;
        case 'BIN': { const y = S.pop(), x = S.pop(); S.push(mcBinop(a, x, y, at)); break; }
        case 'UN': { const x = S.pop(); S.push(a === '!' ? (x ? 0 : 1) : a === '-' ? mcInt32(-x) : ~x); break; }
        case 'JMP': fr.pc = a; break;
        case 'JZ': if (!S.pop()) fr.pc = a; break;
        case 'JNZ': if (S.pop()) fr.pc = a; break;
        case 'CALL': {
          if (ctx.frames.length > 300) throw new MiniCError('too many nested calls: is a function calling itself forever?', at, 'deep');
          const args = S.slice(S.length - b);
          mcPushCall(ctx, progs, fr.pg, a, args, K, env);
          S.length -= b;
          break;
        }
        case 'CALLP': {
          const fp = S[S.length - 1], fi = fp - MC_FN;
          if (fi < 0 || fi >= prog.funcs.length) throw new MiniCError(`called a function pointer that does not point to a function (${fp})`, at, 'badcall');
          if (prog.funcs[fi].nparams !== a && !prog.funcs[fi].type.variadic) throw new MiniCError(`${prog.funcs[fi].name}() takes ${prog.funcs[fi].nparams} arguments, but was called through a pointer with ${a}`, at, 'badcall');
          const args = S.slice(S.length - 1 - a, S.length - 1);
          mcPushCall(ctx, progs, fr.pg, fi, args, K, env);
          S.length -= a + 1;
          break;
        }
        case 'CALLH': {
          const args = S.slice(S.length - b);
          const r = env.call(a, args, ctx, at, K);
          S.length -= b;
          if (r.ecall) { env.ecall(ctx, r.ecall.num, r.ecall.args, at); break; }
          S.push(r.value ?? 0);
          if (r.switch) return { status: 'switch', used };
          break;
        }
        case 'ECALL': { const args = S.splice(S.length - b, b); env.ecall(ctx, a, args, at); break; }
        case 'RET': {
          const v = S.pop();
          const done = ctx.frames.pop();
          ctx.sp = done.savedSp; ctx.stackLo = done.savedLo;
          if (!ctx.frames.length) return { status: 'done', value: v, used };
          if (done.trap) { const rv = env.trapReturn(ctx, done); if (rv !== undefined) S.push(rv); }
          else S.push(v);
          break;
        }
        default: throw new MiniCError(`bad instruction ${op}`, at);
      }
    }
    return { status: 'running', used };
  } catch (e) {
    if (e instanceof MiniCFault) { if (fr) fr.pc = pc0; return { status: 'fault', fault: e, used, at, kernel: fr ? fr.kernel : false }; }
    const err = e instanceof MiniCError ? (e.where || !at ? e : new MiniCError(e.short, at, e.kind)) : new MiniCError(String(e && e.message || e), at);
    return { status: 'error', error: err, used, kernel: fr ? fr.kernel : false };
  }
}

/** Read a 0-terminated string through env. */
export function mcReadString(env, ctx, addr, kernel, max = 4096) {
  let s = '';
  for (let i = 0; i < max; i++) { const c = env.read(ctx, addr + i, kernel); if (!c) return s; s += String.fromCharCode(c & 0xffff); }
  return s;
}
/** printf-style formatting: %d %i %u %x %p %c %s %%, with widths. strArg(v) turns a %s argument into text. */
export function mcFormat(fmt, args, strArg) {
  let i = 0;
  return fmt.replace(/%(-?\d*)(l*)([diuxpcs%])/g, (m, w, l, c) => {
    if (c === '%') return '%';
    const v = args[i++] ?? 0;
    const s = c === 's' ? (v ? strArg(v) : '(null)') : c === 'x' ? (v >>> 0).toString(16) : c === 'p' ? `0x${(v >>> 0).toString(16)}` : c === 'c' ? String.fromCharCode(v) : c === 'u' ? String(v >>> 0) : String(v | 0);
    const n = Math.abs(Number(w) || 0);
    return w.startsWith('-') ? s.padEnd(n) : s.padStart(n);
  });
}
