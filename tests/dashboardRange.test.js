const test = require("node:test");
const assert = require("node:assert");
const { loadTs } = require("./loadTs");

const { dashboardSince } = loadTs("src/lib/dashboardRange.ts");
const now = new Date(2026, 11, 12, 15, 0); // sábado, 12/12/2026
const day = d => [d.getFullYear(), d.getMonth() + 1, d.getDate()].join("-");

test("Total busca tudo", () => {
  assert.strictEqual(dashboardSince("all_time", now), null);
});

test("Hoje e Semana cobrem as 8 semanas do gráfico", () => {
  assert.strictEqual(day(dashboardSince("today", now)), "2026-10-19");
  assert.strictEqual(day(dashboardSince("this_week", now)), "2026-10-19");
});

test("Mês cobre o mês anterior ou as 8 semanas, o que começar antes", () => {
  assert.strictEqual(day(dashboardSince("this_month", now)), "2026-10-19");
  assert.strictEqual(day(dashboardSince("this_month", new Date(2026, 11, 30))), "2026-11-1");
});

test("Ano cobre o ano anterior inteiro (selo de variação)", () => {
  assert.strictEqual(day(dashboardSince("this_year", now)), "2025-1-1");
});
