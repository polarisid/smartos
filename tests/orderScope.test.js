const test = require("node:test");
const assert = require("node:assert");
const { loadTs } = require("./loadTs");

const { orderNumbersOf, mergeOrders } = loadTs("src/lib/orderScope.ts");

test("orderNumbersOf junta as paradas sem repetir e ignora rota vazia ou nula", () => {
  const routes = [{ stops: [{ serviceOrder: "1" }, { serviceOrder: "2" }] }, null, {}, { stops: [{ serviceOrder: "2" }, { serviceOrder: "" }, {}] }];
  assert.deepStrictEqual(Array.from(orderNumbersOf(routes)), ["1", "2"]);
});

test("orderNumbersOf aceita filtrar as paradas", () => {
  const routes = [{ stops: [{ serviceOrder: "1", parts: [] }, { serviceOrder: "2", parts: [{}] }] }];
  assert.deepStrictEqual(Array.from(orderNumbersOf(routes, s => (s.parts || []).length > 0)), ["2"]);
});

test("mergeOrders não repete e devolve da mais recente para a mais antiga", () => {
  const at = (id, day) => ({ id, date: new Date(2026, 0, day) });
  const merged = mergeOrders([at("a", 2), at("b", 9)], undefined, [at("a", 2), at("c", 5)]);
  assert.deepStrictEqual(Array.from(merged, o => o.id), ["b", "c", "a"]);
});
