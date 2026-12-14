import assert from "node:assert/strict";

type Value = string | number | null;
export type SqlRow = Record<string, Value>;
export type SqlRowFilter = {
  column: string;
  values: ReadonlySet<string | number | null>;
};
function values(input: string, start: number): Value[][] {
  const rows: Value[][] = [];
  let i = start;
  const skip = () => {
    while (i < input.length && /\s/.test(input[i])) i++;
  };
  while (i < input.length) {
    skip();
    if (input[i] !== "(") break;
    i++;
    const row: Value[] = [];
    while (i < input.length) {
      skip();
      let value: Value;
      if (input[i] === "'") {
        i++;
        let out = "",
          begin = i,
          closed = false;
        while (i < input.length) {
          if (input[i] === "\\") {
            out += input.slice(begin, i);
            i++;
            assert.ok(i < input.length, "Invalid SQL escape");
            const c = input[i++];
            out +=
              (
                {
                  "0": "\0",
                  b: "\b",
                  n: "\n",
                  r: "\r",
                  t: "\t",
                  Z: "\x1a",
                } as Record<string, string>
              )[c] ?? c;
            begin = i;
          } else if (input[i] === "'") {
            out += input.slice(begin, i);
            i++;
            if (input[i] === "'") {
              out += "'";
              i++;
              begin = i;
            } else {
              closed = true;
              break;
            }
          } else i++;
        }
        assert.ok(closed, "Unterminated SQL string");
        value = out;
      } else {
        const begin = i;
        while (i < input.length && input[i] !== "," && input[i] !== ")") i++;
        const token = input.slice(begin, i).trim();
        if (token === "NULL") value = null;
        else if (/^-?\d+(?:\.\d+)?$/.test(token)) {
          value = Number(token);
          assert.ok(
            Number.isFinite(value) &&
              (!Number.isInteger(value) || Number.isSafeInteger(value)),
            "Unsafe SQL number",
          );
        } else throw new Error("Unsupported SQL value");
      }
      row.push(value);
      skip();
      if (input[i] === ",") {
        i++;
        continue;
      }
      assert.equal(input[i], ")", "Invalid SQL row");
      i++;
      break;
    }
    rows.push(row);
    skip();
    if (input[i] === ",") {
      i++;
      continue;
    }
    assert.equal(input[i], ";", "Unterminated SQL insert");
    return rows;
  }
  throw new Error("SQL insert has no values");
}
export function parseWordPressTables(
  sql: string,
  names: readonly string[],
): Record<string, SqlRow[]> {
  assert.ok(
    names.length > 0 && names.every((name) => /^wp_[a-z_]+$/.test(name)),
    "Invalid table allowlist",
  );
  const data: Record<string, SqlRow[]> = {};
  const pattern = new RegExp(
    "^INSERT INTO `(" + names.join("|") + ")` \\(([^\\n]+)\\) VALUES\\s*\\n",
    "gm",
  );
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(sql))) {
    const columns = [...match[2].matchAll(/`([^`]+)`/g)].map((item) => item[1]);
    for (const row of values(sql, pattern.lastIndex)) {
      assert.equal(row.length, columns.length, "SQL column count mismatch");
      (data[match[1]] ??= []).push(
        Object.fromEntries(columns.map((name, index) => [name, row[index]])),
      );
    }
  }
  return data;
}
export function parseWordPressTablesFiltered(
  sql: string,
  names: readonly string[],
  filters: Readonly<Record<string, SqlRowFilter>>,
): Record<string, SqlRow[]> {
  assert.ok(
    names.length > 0 && names.every((name) => /^wp_[a-z_]+$/.test(name)),
    "Invalid table allowlist",
  );
  const data: Record<string, SqlRow[]> = {};
  const pattern = new RegExp(
    "^INSERT INTO `(" + names.join("|") + ")` \\(([^\\n]+)\\) VALUES\\s*\\n",
    "gm",
  );
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(sql))) {
    const table = match[1],
      columns = [...match[2].matchAll(/`([^`]+)`/g)].map((item) => item[1]),
      filter = filters[table];
    if (!filter) {
      for (const row of values(sql, pattern.lastIndex)) {
        assert.equal(row.length, columns.length, "SQL column count mismatch");
        (data[table] ??= []).push(
          Object.fromEntries(columns.map((name, index) => [name, row[index]])),
        );
      }
      continue;
    }
    const index = columns.indexOf(filter.column);
    assert.ok(index >= 0, `Unknown SQL filter column ${filter.column}`);
    let cursor = pattern.lastIndex;
    while (cursor < sql.length) {
      while (cursor < sql.length && /\s/.test(sql[cursor])) cursor++;
      if (sql[cursor] !== "(") break;
      const rowStart = cursor,
        fields: string[] = [];
      let fieldStart = cursor + 1,
        quoted = false,
        escaped = false,
        rowEnd = -1;
      cursor++;
      for (; cursor < sql.length; cursor++) {
        const char = sql[cursor];
        if (quoted) {
          if (escaped) escaped = false;
          else if (char === "\\") escaped = true;
          else if (char === "'") {
            if (sql[cursor + 1] === "'") cursor++;
            else quoted = false;
          }
        } else if (char === "'") quoted = true;
        else if (char === ",") {
          fields.push(sql.slice(fieldStart, cursor));
          fieldStart = cursor + 1;
        } else if (char === ")") {
          fields.push(sql.slice(fieldStart, cursor));
          rowEnd = cursor + 1;
          break;
        }
      }
      assert.ok(
        rowEnd > rowStart && fields.length === columns.length,
        "Invalid SQL row",
      );
      const filterValue = values(`(${fields[index].trim()});`, 0)[0]?.[0];
      if (filter.values.has(filterValue ?? null)) {
        const single = `INSERT INTO \`${table}\` (${match[2]}) VALUES\n${sql.slice(rowStart, rowEnd)};`;
        const parsed = parseWordPressTables(single, [table])[table]?.[0];
        assert.ok(parsed, "Invalid filtered SQL row");
        (data[table] ??= []).push(parsed);
      }
      cursor = rowEnd;
      while (cursor < sql.length && /\s/.test(sql[cursor])) cursor++;
      if (sql[cursor] === ",") {
        cursor++;
        continue;
      }
      if (sql[cursor] === ";") break;
      throw new Error("Unterminated SQL insert");
    }
  }
  return data;
}
