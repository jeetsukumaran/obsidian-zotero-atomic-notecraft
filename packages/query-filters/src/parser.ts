import type { QueryNode } from './types';
interface Token { type: string; pos: number; value: string; quoted: boolean; flags: string; }
  export const aliases: Readonly<Record<string, string>> = Object.freeze({
    abstract: "abstractnote", citekey: "citationkey", publication: "publicationtitle",
    path: "collectionpath", added: "dateadded", modified: "datemodified",
    accessed: "accessdate", mime: "contenttype", file: "filename",
  });
  export const specialFields = ("itemType key year dateAdded dateModified creator tag collection " +
    "collectionPath library note annotation attachment content related parent reference " +
    "text comment color page annotationType annotationText annotationComment annotationColor " +
    "annotationPageLabel firstName lastName name role filename contentType indexed indexState journal").split(" ");
  export const dateFields = new Set(("year date dateadded datemodified accessdate originaldate filingdate " +
    "issuedate datedecided dateenacted prioritydate").split(" "));
  export const controls = new Set(["match-case", "ignore-case", "match-accent", "ignore-accent", "similar", "before", "after"]);
  export const canonical = (name: string): string => { const key = name.toLowerCase(); return Object.hasOwn(aliases, key) ? aliases[key]! : key; };

  export class QueryError extends Error {
    readonly position: number;
    constructor(message: string, position = 0) {
      super(`${message} (column ${position + 1})`);
      this.name = "QueryError";
      this.position = position;
    }
  }

  function tokenize(source: string): Token[] {
    if (source.length > 8192) throw new QueryError("Query exceeds 8192 characters");
    const tokens: Token[] = [];
    const emit = (token: Partial<Token> & Pick<Token, "type" | "pos">): void => { tokens.push({ value: "", flags: "", quoted: false, ...token }); };
    let i = 0;
    while (i < source.length) {
      if (/\s/.test(source[i]!)) { i++; continue; }
      const start = i;
      const c = source[i++]!;
      if ("():[]-".includes(c)) { emit({ type: c, pos: start }); continue; }
      if (c === '"') {
        let value = "", closed = false;
        while (i < source.length) {
          const ch = source[i++]!;
          if (ch === '"') { closed = true; break; }
          if (ch === "\\") {
            if (i >= source.length) break;
            const escaped = source[i++]!;
            value += ['"', "\\"].includes(escaped) ? escaped : "\\" + escaped;
          }
          else value += ch;
        }
        if (!closed) throw new QueryError("Unclosed quoted phrase", start);
        emit({ type: "term", value, quoted: true, pos: start });
        continue;
      }
      if (c === "/") {
        let value = "", closed = false, inClass = false;
        while (i < source.length) {
          const ch = source[i++]!;
          if (ch === "\\" && i < source.length) { value += ch + source[i++]!; continue; }
          if (ch === "[") inClass = true;
          if (ch === "]") inClass = false;
          if (ch === "/" && !inClass) { closed = true; break; }
          value += ch;
        }
        if (!closed) throw new QueryError("Unclosed regular expression", start);
        let flags = "";
        while (i < source.length && /[a-z]/i.test(source[i]!)) flags += source[i++]!;
        if (!/^[imsu]*$/.test(flags) || new Set(flags).size !== flags.length) {
          throw new QueryError("Regex flags may contain i, m, s, and u once each", start);
        }
        try { new RegExp(value, flags); }
        catch (error) { throw new QueryError(`Invalid regex: ${error instanceof Error ? error.message : String(error)}`, start); }
        emit({ type: "regex", value, flags, pos: start });
        continue;
      }
      let value = c;
      while (i < source.length && !/[\s():[\]"]/.test(source[i]!)) {
        if (source[i] === "\\" && i + 1 < source.length) { i++; value += source[i++]!; }
        else value += source[i++]!;
      }
      emit({ type: value === "OR" ? "OR" : "term", value, quoted: false, pos: start });
    }
    emit({ type: "end", pos: source.length });
    return tokens;
  }

  export function parseQuery(source: string): QueryNode {
    const tokens = tokenize(source);
    let index = 0, depth = 0;
    const peek = (): Token => tokens[index]!;
    const take = (): Token => tokens[index++]!;
    const expect = (type: string): Token => {
      if (peek().type !== type) throw new QueryError(`Expected '${type}'`, peek().pos);
      return take();
    };
    function expression(): QueryNode {
      const branches = [conjunction()];
      while (peek().type === "OR") { take(); branches.push(conjunction()); }
      return branches.length === 1 ? branches[0]! : { kind: "or", children: branches };
    }
    function conjunction(): QueryNode {
      const children: QueryNode[] = [];
      while (!["OR", ")", "]", "end"].includes(peek().type)) children.push(unary());
      if (!children.length) throw new QueryError("Expected a search expression", peek().pos);
      return children.length === 1 ? children[0]! : { kind: "and", children };
    }
    function unary(): QueryNode {
      if (++depth > 64) throw new QueryError("Query nesting exceeds 64 levels", peek().pos);
      const token = take();
      let node: QueryNode;
      if (token.type === "-") node = { kind: "not", child: unary() };
      else if (token.type === "(") { node = expression(); expect(")"); }
      else if (token.type === "[") {
        const name = expect("term");
        if (name.quoted) throw new QueryError("Use an unquoted field name", name.pos);
        if (peek().type === "]") node = { kind: "exists", field: canonical(name.value), pos: name.pos };
        else {
          expect(":");
          node = { kind: "field", field: canonical(name.value), child: expression(), property: true, pos: name.pos };
        }
        expect("]");
      }
      else if (token.type === "term" && !token.quoted && peek().type === ":") {
        take();
        node = { kind: "field", field: canonical(token.value), child: unary(), pos: token.pos };
      }
      else if (token.type === "term" || token.type === "regex") {
        node = { kind: token.type === "regex" ? "regex" : "literal", ...token };
      }
      else throw new QueryError("Expected a term, field, or group", token.pos);
      depth--;
      return node;
    }
    if (peek().type === "end") return { kind: "all" };
    const ast = expression();
    expect("end");
    return ast;
  }

