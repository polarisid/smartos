const test = require("node:test");
const assert = require("node:assert");
const { loadTs } = require("./loadTs");

const { fetchAllRows, routesSinceFilter, stopsWithAnyOrderFilter, chunk } = loadTs("src/lib/routeQueries.ts");

const table = (n) => Array.from({ length: n }, (_, i) => ({ id: String(i) }));
// Imita o servidor: nunca devolve mais que `max` linhas.
const server = (rows, calls, max = 1000) => async (from, to) => {
    calls.push([from, to]);
    return { data: rows.slice(from, Math.min(to + 1, from + max)), error: null };
};

test("lê além do limite de 1000 linhas do servidor", async () => {
    const calls = [];
    const rows = await fetchAllRows(server(table(1225), calls));
    assert.strictEqual(rows.length, 1225);
    assert.deepStrictEqual(calls, [[0, 999], [1000, 1999]]);
});

test("múltiplo exato do tamanho da página: pede mais uma e para na vazia", async () => {
    const calls = [];
    assert.strictEqual((await fetchAllRows(server(table(2000), calls))).length, 2000);
    assert.strictEqual(calls.length, 3);
});

test("linha repetida entre páginas (rota criada durante a leitura) entra uma vez", async () => {
    const pages = [[{ id: "a" }, { id: "b" }], [{ id: "b" }]];
    const rows = await fetchAllRows(async () => ({ data: pages.shift(), error: null }), 2);
    assert.deepStrictEqual(rows.map(r => r.id), ["a", "b"]);
});

test("erro em qualquer página é lançado, sem devolver lista pela metade", async () => {
    let n = 0;
    await assert.rejects(
        fetchAllRows(async () => (n++ === 0 ? { data: table(2), error: null } : { data: null, error: { code: "57014" } }), 2),
        (e) => e.code === "57014",
    );
});

test("filtro de período inclui abertas e as três datas da rota", () => {
    assert.strictEqual(
        routesSinceFilter(new Date("2026-11-04T03:00:00.000Z")),
        "is_active.eq.true,is_draft.eq.true,created_at.gte.2026-11-04T03:00:00.000Z,departure_date.gte.2026-11-04T03:00:00.000Z,planned_date.gte.2026-11-04T03:00:00.000Z",
    );
});

test("filtro por OS: valor entre aspas, com escape", () => {
    assert.strictEqual(
        stopsWithAnyOrderFilter(["4170001", 'a"b,c']),
        'stops.cs."[{\\"serviceOrder\\":\\"4170001\\"}]",stops.cs."[{\\"serviceOrder\\":\\"a\\\\\\"b,c\\"}]"',
    );
});

test("chunk divide a lista", () => {
    assert.deepStrictEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
});
