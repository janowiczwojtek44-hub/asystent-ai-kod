// Baza w pamięci dla testów serwera: tyle PostgREST, ile używa aplikacja. Porównania z NULL zachowują się jak w SQL.
const plain = value => value instanceof Date ? value.toISOString() : value;
const compare = {
  eq: (a, b) => a !== null && a === b, neq: (a, b) => a !== null && a !== b, is: (a, b) => a === b,
  gt: (a, b) => a !== null && a > b, gte: (a, b) => a !== null && a >= b, lt: (a, b) => a !== null && a < b, lte: (a, b) => a !== null && a <= b,
  in: (a, list) => a !== null && list.includes(a), cs: (a, list) => Array.isArray(a) && list.every(item => a.includes(item)),
};
const literal = text => text === "null" ? null : text === "true" ? true : text === "false" ? false : text;
const listOf = text => Array.isArray(text) ? text : String(text).replace(/^\(|\)$/g, "").split(",");

/**
 * tables: { nazwa: [wiersze] }, rpc: { nazwa: args => wynik }, unique: { tabela: [kolumny] },
 * broken: ({ table, op }) => kod błędu albo null (udaje awarię), defaults: { tabela: wartości, które baza wpisuje sama }.
 */
export function memoryDb(tables = {}, { rpc = {}, unique = {}, defaults = {}, broken = () => null } = {}) {
  let last = 0;
  const calls = [];
  const from = table => {
    const state = { op: "select", filters: [], orders: [], skip: 0, limit: Infinity, one: false, wanted: false, count: false, values: null, conflict: null, aliases: [] };
    const value = (row, column) => plain(row[column]) ?? null;
    const add = (name, column, wanted) => { state.filters.push(row => compare[name](value(row, column), plain(wanted))); return chain; };
    const run = () => {
      calls.push({ table, op: state.op, values: state.values });
      const code = broken({ table, op: state.op, values: state.values });
      if (code) return { data: null, count: null, error: { code: code === "network" ? "" : code, message: "test outage" } };
      const all = tables[table] ||= [], matching = all.filter(row => state.filters.every(test => test(row)));
      let result = matching;
      if (state.op === "update") for (const row of matching) Object.assign(row, state.values);
      if (state.op === "delete") tables[table] = all.filter(row => !matching.includes(row));
      if (state.op === "insert" || state.op === "upsert") {
        result = [];
        for (const values of [state.values].flat()) {
          const key = state.conflict?.columns || unique[table], twin = key && all.find(row => key.every(column => value(row, column) !== null && value(row, column) === (plain(values[column]) ?? null)));
          if (twin && state.op === "insert") return { data: null, error: { code: "23505", message: "duplicate" } };
          if (twin && state.conflict?.ignore) continue;
          if (twin) { Object.assign(twin, values); result.push(twin); continue; }
          const row = { id: `00000000-0000-4000-8000-${String(++last).padStart(12, "0")}`, created_at: new Date().toISOString(), ...defaults[table], ...values };
          all.push(row); result.push(row);
        }
      }
      for (const [column, up] of [...state.orders].reverse()) result = [...result].sort((a, b) => { const [x, y] = [value(a, column), value(b, column)]; return x === y ? 0 : x === null ? 1 : y === null ? -1 : (x < y) === up ? -1 : 1; });
      const rows = result.slice(state.skip, state.skip + state.limit).map(row => ({ ...structuredClone(row), ...Object.fromEntries(state.aliases.map(([, alias, column]) => [alias, value(row, column)])) }));
      return { data: state.op !== "select" && !state.wanted ? null : state.head ? null : state.one ? rows[0] ?? null : rows, count: state.count ? result.length : null, error: null };
    };
    const chain = {
      select: (columns, options) => { state.wanted = true; state.aliases = [...String(columns || "").matchAll(/(\w+):(\w+)/g)]; if (options?.count) state.count = true; if (options?.head) state.head = true; return chain; },
      insert: values => { state.op = "insert"; state.values = values; return chain; },
      update: values => { state.op = "update"; state.values = values; return chain; },
      delete: () => { state.op = "delete"; return chain; },
      upsert: (values, options = {}) => { state.op = "upsert"; state.values = values; state.conflict = { columns: options.onConflict?.split(","), ignore: options.ignoreDuplicates }; return chain; },
      not: (column, name, wanted) => { const list = name === "in" ? listOf(wanted) : literal(String(wanted)); state.filters.push(row => (name === "is" || value(row, column) !== null) && !compare[name](value(row, column), list)); return chain; },
      or: text => { const tests = text.split(",").map(item => /^([a-z_]+)\.([a-z]+)\.(.*)$/.exec(item)); state.filters.push(row => tests.some(([, column, name, wanted]) => compare[name](value(row, column), literal(wanted)))); return chain; },
      like: (column, pattern) => { const text = pattern.replace(/^%|%$/g, ""); state.filters.push(row => String(row[column] ?? "").includes(text)); return chain; },
      ilike: (column, pattern) => { const text = pattern.replace(/^%|%$/g, "").replace(/\\(.)/g, "$1").toLowerCase(); state.filters.push(row => String(row[column] ?? "").toLowerCase().includes(text)); return chain; },
      contains: (column, list) => add("cs", column, list),
      order: (column, { ascending = true } = {}) => { state.orders.push([column, ascending]); return chain; },
      limit: size => { state.limit = size; return chain; },
      range: (first, last) => { state.skip = first; state.limit = last - first + 1; return chain; },
      maybeSingle: () => { state.one = true; return chain; }, single: () => { state.one = true; return chain; }, returns: () => chain, abortSignal: () => chain,
      then: (done, failed) => Promise.resolve().then(run).then(done, failed), catch: failed => Promise.resolve().then(run).catch(failed),
    };
    for (const name of ["eq", "neq", "is", "gt", "gte", "lt", "lte", "in"]) chain[name] = (column, wanted) => add(name, column, wanted);
    return chain;
  };
  return {
    tables, calls, from,
    rpc: async (name, args) => {
      calls.push({ rpc: name, args });
      const code = broken({ rpc: name, op: "rpc" });
      return code ? { data: null, error: { code: code === "network" ? "" : code, message: "test outage" } } : { data: typeof rpc[name] === "function" ? await rpc[name](args) : rpc[name] ?? null, error: null };
    },
  };
}
