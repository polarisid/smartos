const test = require("node:test");
const assert = require("node:assert/strict");
const { loadTs } = require("./loadTs");

const lib = loadTs("src/lib/stock.ts");

const item = (over = {}) => ({ id: "i1", name: "Fita open cell", kind: "insumo", unit: "rolo", stockQty: 10, minQty: 2, isActive: true, useRepairCodes: [], ...over });
const mov = (over = {}) => ({ id: "m1", itemId: "i1", kind: "saida", quantity: 1, technicianId: "t1", technicianName: "Maria", movedAt: "2026-11-10T15:00:00.000Z", ...over });
const order = (over = {}) => ({ technicianId: "t1", date: "2026-11-12T15:00:00.000Z", equipmentType: "TV/AV", serviceType: "reparo_samsung", repairCode: "A10", ...over });

test("quantidade: vírgula, ponto, milhar e valores inválidos", () => {
    assert.equal(lib.parseQuantity("2"), 2);
    assert.equal(lib.parseQuantity("2,5"), 2.5);
    assert.equal(lib.parseQuantity("2.5"), 2.5);
    assert.equal(lib.parseQuantity("1.234,5"), 1234.5);
    assert.equal(lib.parseQuantity(" 3 "), 3);
    assert.equal(lib.parseQuantity("0"), undefined);
    assert.equal(lib.parseQuantity("-1"), undefined);
    assert.equal(lib.parseQuantity(""), undefined);
    assert.equal(lib.parseQuantity("abc"), undefined);
    assert.equal(lib.parseQuantity("1,2345"), 1.235);
});

test("quantidade com sinal (ajuste)", () => {
    assert.equal(lib.parseSignedQuantity("-2"), -2);
    assert.equal(lib.parseSignedQuantity("+1,5"), 1.5);
    assert.equal(lib.parseSignedQuantity("3"), 3);
    assert.equal(lib.parseSignedQuantity("0"), undefined);
    assert.equal(lib.parseSignedQuantity("-"), undefined);
});

test("situação do estoque: negativo, zerado, abaixo do mínimo e ok", () => {
    assert.equal(lib.stockLevel({ stockQty: -1, minQty: 2 }), "negativo");
    assert.equal(lib.stockLevel({ stockQty: 0, minQty: 0 }), "zerado");
    assert.equal(lib.stockLevel({ stockQty: 2, minQty: 2 }), "baixo");
    assert.equal(lib.stockLevel({ stockQty: 3, minQty: 2 }), "ok");
    assert.equal(lib.stockLevel({ stockQty: 1, minQty: 0 }), "ok");
});

test("resumo e ordenação: alertas primeiro, inativos no fim", () => {
    const items = [
        item({ id: "ok", name: "Pano", stockQty: 9 }),
        item({ id: "baixo", name: "Cola", stockQty: 1 }),
        item({ id: "neg", name: "Fita", stockQty: -2 }),
        item({ id: "zero", name: "Álcool", stockQty: 0 }),
        item({ id: "off", name: "Antigo", stockQty: 0, isActive: false }),
    ];
    assert.deepEqual(lib.stockSummary(items), { active: 4, alerts: 3, negative: 1, zero: 1, low: 1 });
    assert.deepEqual(lib.sortItems(items).map(i => i.id), ["neg", "zero", "baixo", "ok", "off"]);
});

test("filtro de itens: tipo, busca sem acento, só alertas e inativos", () => {
    const items = [
        item({ id: "a", name: "Álcool isopropílico", stockQty: 0 }),
        item({ id: "b", name: "Chave Philips", kind: "ferramenta", stockQty: 5 }),
        item({ id: "c", name: "Cola", isActive: false }),
    ];
    assert.deepEqual(lib.filterItems(items, {}).map(i => i.id), ["a", "b"]);
    assert.deepEqual(lib.filterItems(items, { kind: "ferramenta" }).map(i => i.id), ["b"]);
    assert.deepEqual(lib.filterItems(items, { search: "alcool" }).map(i => i.id), ["a"]);
    assert.deepEqual(lib.filterItems(items, { onlyAlerts: true }).map(i => i.id), ["a"]);
    assert.deepEqual(lib.filterItems(items, { includeInactive: true }).map(i => i.id), ["a", "b", "c"]);
});

test("em posse: só saída de ferramenta ainda aberta", () => {
    const items = [item({ id: "tool", kind: "ferramenta", name: "Chave" }), item({ id: "sup", kind: "insumo" })];
    const now = new Date("2026-11-20T12:00:00.000Z");
    const moves = [
        mov({ id: "1", itemId: "tool", movedAt: "2026-11-10T12:00:00.000Z" }),
        mov({ id: "2", itemId: "tool", closedAt: "2026-11-11T12:00:00.000Z", closedAs: "devolvida" }),
        mov({ id: "3", itemId: "tool", closedAt: "2026-11-11T12:00:00.000Z", closedAs: "baixada" }),
        mov({ id: "4", itemId: "sup" }),
        mov({ id: "5", itemId: "tool", kind: "entrada", technicianId: undefined }),
        mov({ id: "6", itemId: "tool", movedAt: "2026-11-19T12:00:00.000Z", technicianId: "t2", technicianName: "Ana" }),
    ];
    const held = lib.heldTools(items, moves, now);
    assert.deepEqual(held.map(h => h.movement.id), ["1", "6"]);
    assert.deepEqual(held.map(h => h.days), [10, 1]);
    const groups = lib.heldByTechnician(held);
    assert.deepEqual(groups.map(g => [g.technicianName, g.items.length]), [["Ana", 1], ["Maria", 1]]);
    assert.equal(lib.heldLabel(0), "hoje");
    assert.equal(lib.heldLabel(1), "há 1 dia");
    assert.equal(lib.heldLabel(5), "há 5 dias");
});

test("histórico: filtros por item, técnico, tipo, período e busca; mais recentes primeiro", () => {
    const names = { i1: "Fita", i2: "Chave" };
    const nameOf = id => names[id] ?? "";
    const list = [
        mov({ id: "a", itemId: "i1", movedAt: "2026-11-05T15:00:00.000Z" }),
        mov({ id: "b", itemId: "i2", technicianId: "t2", technicianName: "Ana", movedAt: "2026-11-10T15:00:00.000Z", note: "Para a rota do sul" }),
        mov({ id: "c", itemId: "i1", kind: "entrada", technicianId: undefined, technicianName: undefined, movedAt: "2026-11-15T15:00:00.000Z" }),
    ];
    assert.deepEqual(lib.filterMovements(list, {}, nameOf).map(m => m.id), ["c", "b", "a"]);
    assert.deepEqual(lib.filterMovements(list, { itemId: "i1" }, nameOf).map(m => m.id), ["c", "a"]);
    assert.deepEqual(lib.filterMovements(list, { technicianId: "t2" }, nameOf).map(m => m.id), ["b"]);
    assert.deepEqual(lib.filterMovements(list, { kind: "entrada" }, nameOf).map(m => m.id), ["c"]);
    assert.deepEqual(lib.filterMovements(list, { from: "2026-11-08", to: "2026-11-12" }, nameOf).map(m => m.id), ["b"]);
    assert.deepEqual(lib.filterMovements(list, { search: "SUL" }, nameOf).map(m => m.id), ["b"]);
    assert.deepEqual(lib.filterMovements(list, { search: "chave" }, nameOf).map(m => m.id), ["b"]);
    assert.deepEqual(lib.movementTotals(list), { out: 2, in: 1 });
});

test("regra de consumo: equipamento, códigos e padrão (reparo Samsung)", () => {
    const rule = { useEquipment: "TV/AV", useRepairCodes: ["A10"] };
    assert.equal(lib.matchesUsage(rule, order()), true);
    assert.equal(lib.matchesUsage(rule, order({ repairCode: "a10 " })), true);
    assert.equal(lib.matchesUsage(rule, order({ repairCode: "R01" })), false);
    assert.equal(lib.matchesUsage(rule, order({ repairCode: null })), false);
    assert.equal(lib.matchesUsage(rule, order({ equipmentType: "DA" })), false);
    // sem códigos: vale qualquer reparo Samsung do equipamento, nada além disso
    const loose = { useEquipment: "TV/AV", useRepairCodes: [] };
    assert.equal(lib.matchesUsage(loose, order({ repairCode: "R01" })), true);
    assert.equal(lib.matchesUsage(loose, order({ serviceType: "coleta_eco_rma" })), false);
    assert.equal(lib.matchesUsage({ useRepairCodes: [] }, order({ equipmentType: "DA" })), true);
});

test("consumo: reparos desde a ÚLTIMA entrega contra o previsto", () => {
    const fita = item({ useEquipment: "TV/AV", useRepairCodes: ["A10"], repairsPerUnit: 4 });
    const moves = [
        mov({ id: "antiga", movedAt: "2026-10-01T12:00:00.000Z" }),            // não conta: há uma entrega mais nova
        mov({ id: "nova", movedAt: "2026-11-10T15:00:00.000Z", quantity: 1 }), // previsto: 1 x 4 = 4 reparos
    ];
    const orders = [
        order({ date: "2026-11-05T10:00:00.000Z" }),   // antes da entrega: não conta
        order({ date: "2026-11-11T10:00:00.000Z" }),
        order({ date: "2026-11-12T10:00:00.000Z" }),
        order({ date: "2026-11-13T10:00:00.000Z" }),
        order({ date: "2026-11-13T11:00:00.000Z", repairCode: "R01" }),         // outro código: não conta
        order({ date: "2026-11-13T12:00:00.000Z", technicianId: "t2" }),        // outro técnico: não conta
        order({ date: new Date("2026-11-14T10:00:00.000Z") }),                  // Date também vale
    ];
    const [row, ...rest] = lib.consumptionReport([fita], moves, orders);
    assert.equal(rest.length, 0);
    assert.equal(row.technicianName, "Maria");
    assert.equal(row.deliveredQty, 1);
    assert.equal(row.repairs, 4);
    assert.equal(row.capacity, 4);
    assert.equal(row.remaining, 0);
    assert.equal(row.state, "trocar");
});

test("consumo: estados ok / perto do fim / sem meta e ordem de urgência", () => {
    assert.equal(lib.consumptionState(3, 10), "ok");
    assert.equal(lib.consumptionState(8, 10), "atencao");
    assert.equal(lib.consumptionState(10, 10), "trocar");
    assert.equal(lib.consumptionState(15, 10), "trocar");
    assert.equal(lib.consumptionState(7, undefined), "sem_meta");

    const fita = item({ useRepairCodes: ["A10"], repairsPerUnit: 10 });
    const moves = [
        mov({ id: "a", technicianId: "t1", technicianName: "Maria" }),
        mov({ id: "b", technicianId: "t2", technicianName: "Ana" }),
    ];
    const orders = [
        ...Array.from({ length: 9 }, () => order({ technicianId: "t1" })),
        ...Array.from({ length: 2 }, () => order({ technicianId: "t2" })),
    ];
    const rows = lib.consumptionReport([fita], moves, orders);
    assert.deepEqual(rows.map(r => [r.technicianName, r.state, r.remaining]), [["Maria", "atencao", 1], ["Ana", "ok", 8]]);
});

test("consumo: insumo sem regra e ferramenta ficam de fora; quantidade entregue multiplica o previsto", () => {
    const semRegra = item({ id: "x" });
    const ferramenta = item({ id: "y", kind: "ferramenta", repairsPerUnit: 5 });
    const comRegra = item({ id: "z", useRepairCodes: ["A10"], repairsPerUnit: 5 });
    const moves = [mov({ itemId: "x" }), mov({ itemId: "y" }), mov({ itemId: "z", quantity: 3 })];
    const rows = lib.consumptionReport([semRegra, ferramenta, comRegra], moves, []);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].capacity, 15);
    assert.equal(rows[0].repairs, 0);
    assert.equal(rows[0].state, "ok");
    assert.equal(lib.hasUsageRule(semRegra), false);
    assert.equal(lib.hasUsageRule(ferramenta), false);
});

test("consumo: busca de OS começa na entrega mais antiga entre os insumos com regra", () => {
    const comRegra = item({ id: "z", useRepairCodes: ["A10"] });
    const semRegra = item({ id: "x" });
    const moves = [
        mov({ itemId: "z", movedAt: "2026-11-10T15:00:00.000Z" }),
        mov({ id: "m2", itemId: "z", technicianId: "t2", movedAt: "2026-11-02T15:00:00.000Z" }),
        mov({ id: "m3", itemId: "x", movedAt: "2026-01-01T15:00:00.000Z" }),
    ];
    assert.equal(lib.consumptionSince([comRegra, semRegra], moves).toISOString(), "2026-11-02T15:00:00.000Z");
    assert.equal(lib.consumptionSince([semRegra], moves), null);
});

test("códigos de reparo: separa por vírgula/espaço, maiúsculas, sem repetir", () => {
    assert.deepEqual(lib.parseRepairCodes("a10, A11;  a12 a10"), ["A10", "A11", "A12"]);
    assert.deepEqual(lib.parseRepairCodes(""), []);
    assert.equal(lib.usageRuleLabel({ useEquipment: "TV/AV", useRepairCodes: ["A10", "A11"], repairsPerUnit: 40 }), "TV/AV · códigos A10, A11 · 40 reparos por unidade");
    assert.equal(lib.usageRuleLabel({ useRepairCodes: [] }), "");
});

test("planilhas: cabeçalhos e linhas batem, com cor por situação", () => {
    const items = [item({ id: "a", stockQty: 0 }), item({ id: "b", name: "Pano", stockQty: 9 })];
    const sheet = lib.stockSheet(items);
    assert.equal(sheet.rows.length, 2);
    assert.equal(sheet.rows[0].values.length, sheet.headers.length);
    assert.equal(sheet.rows[0].tone, "red");
    assert.equal(sheet.rows[1].tone, "default");

    const hs = lib.heldSheet(lib.heldTools([item({ id: "t", kind: "ferramenta" })], [mov({ itemId: "t" })], new Date("2026-12-20T12:00:00.000Z")));
    assert.equal(hs.rows[0].values.length, hs.headers.length);
    assert.equal(hs.rows[0].tone, "amber");

    const cs = lib.consumptionSheet(lib.consumptionReport([item({ useRepairCodes: ["A10"], repairsPerUnit: 1 })], [mov()], [order()]));
    assert.equal(cs.rows[0].values.length, cs.headers.length);
    assert.equal(cs.rows[0].tone, "red");

    const ms = lib.movementsSheet([mov({ closedAs: "baixada", closedAt: "2026-11-11T12:00:00.000Z" })], () => "Fita", () => "rolo");
    assert.equal(ms.rows[0].values.length, ms.headers.length);
    assert.equal(ms.rows[0].tone, "red");
});

test("erros do banco viram mensagem amigável", () => {
    assert.match(lib.stockErrorMessage(new Error("ESTOQUE_ITEM_INATIVO: este item está desativado")), /desativado/);
    assert.match(lib.stockErrorMessage({ message: "ESTOQUE_JA_FECHADA: x" }), /já foi encerrada/);
    assert.match(lib.stockErrorMessage({ message: "ESTOQUE_BAIXA_ADMIN: x" }), /administrador/);
    assert.match(lib.stockErrorMessage({ message: 'duplicate key value violates unique constraint "stock_items_name_uniq"' }), /mesmo nome|este nome/);
    assert.match(lib.stockErrorMessage({ message: 'update or delete on table "stock_items" violates foreign key constraint "stock_movements_item_id_fkey" on table "stock_movements"' }), /histórico/);
    assert.equal(lib.stockErrorMessage(new Error("qualquer outra coisa")), undefined);
});

test("insumo com código de peça conta as peças lançadas nas rotas do técnico desde a entrega", () => {
  const item = { id: "i1", name: "Fita", kind: "insumo", unit: "rolo", stockQty: 5, minQty: 0, isActive: true, useRepairCodes: [], usePartCode: "fita-oc", repairsPerUnit: 4 };
  const delivery = { id: "m1", itemId: "i1", kind: "saida", quantity: 1, technicianId: "t1", technicianName: "Ana", movedAt: "2026-05-10T12:00:00.000Z" };
  const stop = (...parts) => ({ parts });
  const routes = [
    { technicianId: "t1", plannedDate: "2026-05-11", stops: [stop({ code: "FITA-OC", quantity: 2 }), stop({ code: "OUTRA", quantity: 9 }), { isReallocated: true, parts: [{ code: "FITA-OC", quantity: 5 }] }] },
    { technicianId: "t1", plannedDate: "2026-05-01", stops: [stop({ code: "FITA-OC", quantity: 7 })] }, // antes da entrega
    { technicianId: "t1", plannedDate: "2026-05-12", isDraft: true, stops: [stop({ code: "FITA-OC", quantity: 7 })] },
    { technicianId: "t2", plannedDate: "2026-05-11", stops: [stop({ code: "FITA-OC", quantity: 7 })] }, // outro técnico
    { technicianId: "t1", departureDate: "2026-05-13", stops: [stop({ code: " fita-oc " })] }, // sem quantidade = 1
  ];
  const [row] = lib.consumptionReport([item], [delivery], [], routes);
  assert.equal(row.repairs, 3);
  assert.equal(row.capacity, 4);
  assert.equal(row.state, "ok");
  assert.match(lib.usageRuleLabel(item), /peça fita-oc na rota/);
});

test("sortRequests: pendentes primeiro (mais antigas no topo), depois as demais da mais recente para a mais antiga", () => {
  const r = (id, status, requestedAt) => ({ id, itemId: "i1", quantity: 1, technicianId: "t1", status, requestedAt });
  const out = lib.sortRequests([
    r("a", "atendida", "2026-05-01T10:00:00Z"),
    r("b", "pendente", "2026-05-03T10:00:00Z"),
    r("c", "recusada", "2026-05-02T10:00:00Z"),
    r("d", "pendente", "2026-05-02T09:00:00Z"),
  ]).map(x => x.id);
  assert.deepEqual(out, ["d", "b", "c", "a"]);
});
