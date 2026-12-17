const test = require("node:test");
const assert = require("node:assert");
const { loadTs } = require("./loadTs");

const { buildQueue, sortQueue, groupByCity, queueSummary, queueSheet } = loadTs("src/lib/osQueue.ts");

const now = new Date(2026, 11, 12, 10);
const at = d => new Date(2026, 11, d, 12);
const open = (os, extra = {}) => ({ os, requestDate: "01/12/2026", ...extra });
const visit = (os, day, isFinalized, extra = {}) => ({ id: `${os}-${day}`, serviceOrderNumber: os, date: at(day), isFinalized, ...extra });
const route = (id, created, stops, extra = {}) => ({ id, name: id, createdAt: at(created), isActive: true, stops, ...extra });
const queueOf = (rows, os) => rows.find(r => r.os === os).queue;

test("cada OS cai na fila da próxima ação", () => {
    const rows = buildQueue(
        [open("1"), open("2"), open("3"), open("4", { appointmentDate: "15/12/2026" }), open("5", { appointmentDate: "15/12/2026" })],
        [visit("2", 5, false, { pendingReason: "Peça" }), visit("3", 6, true)],
        [route("R4", 2, [{ serviceOrder: "4", firstVisitDate: "15/12/2026" }]), route("R5", 2, [{ serviceOrder: "5", firstVisitDate: "14/12/2026" }])],
        [], now,
    );
    assert.strictEqual(queueOf(rows, "1"), "rota");
    assert.strictEqual(queueOf(rows, "2"), "retorno");
    assert.strictEqual(queueOf(rows, "3"), "baixar");
    assert.strictEqual(queueOf(rows, "4"), "em_rota");
    assert.strictEqual(queueOf(rows, "5"), "data");
    assert.match(queueSummary(rows.find(r => r.os === "2")), /05\/12\/2026: Peça/);
});

test("rota criada depois da pendência é a nova tentativa; rota de antes não conta", () => {
    const visits = [visit("1", 5, false), visit("2", 5, false)];
    const rows = buildQueue([open("1"), open("2")], visits, [route("nova", 8, [{ serviceOrder: "1" }]), route("velha", 3, [{ serviceOrder: "2" }])], [], now);
    assert.strictEqual(queueOf(rows, "1"), "em_rota");
    assert.strictEqual(queueOf(rows, "2"), "retorno");
});

test("atendimento de antes da solicitação, ignorado na rota, parada realocada e rota cancelada não contam", () => {
    const rows = buildQueue(
        [open("1", { requestDate: "10/12/2026" }), open("2"), open("3")],
        [visit("1", 5, true), visit("2", 5, true, { ignoreInRoute: true })],
        [route("A", 2, [{ serviceOrder: "3", isReallocated: true }]), route("B", 2, [{ serviceOrder: "3" }], { isCanceled: true })],
        [], now,
    );
    assert.deepStrictEqual(Array.from(rows, r => r.queue), ["rota", "rota", "rota"]);
});

test("rascunho vale como rota, mas a publicada tem prioridade; rota de entrega só vira observação", () => {
    const rows = buildQueue(
        [open("1"), open("2")],
        [],
        [route("rascunho", 9, [{ serviceOrder: "1" }], { isDraft: true }), route("publicada", 2, [{ serviceOrder: "1" }])],
        [route("Entrega W50", 2, [{ serviceOrder: "2" }], { kind: "delivery" })], now,
    );
    assert.strictEqual(rows.find(r => r.os === "1").route.name, "publicada");
    assert.strictEqual(queueOf(rows, "2"), "rota");
    assert.strictEqual(rows.find(r => r.os === "2").deliveryRouteName, "Entrega W50");
});

test("atraso, ordenação e agrupamento por cidade", () => {
    const rows = buildQueue(
        [open("1", { appointmentDate: "10/12/2026", city: "Lagarto" }), open("2", { appointmentDate: "02/12/2026", city: "aracaju" }), open("3", { city: "Aracaju", agingDays: 30 })],
        [], [], [], now,
    );
    assert.deepStrictEqual(Array.from(rows, r => r.os), ["2", "1", "3"]);
    assert.strictEqual(rows[0].lateDays, 10);
    assert.deepStrictEqual(Array.from(sortQueue(rows, "pendente"), r => r.os)[0], "3");
    assert.deepStrictEqual(Array.from(groupByCity(rows), g => [g.city, g.rows.length].join(":")), ["aracaju:2", "Lagarto:1"]);
});

test("reparo concluído no GSPN sem atendimento aqui vai para baixar, não para rota", () => {
    const rows = buildQueue(
        [open("1", { status: "Repair Completed" }), open("2", { status: "Pending" }), open("3", { status: "Repair Completed" })],
        [visit("3", 5, false)], [], [], now,
    );
    assert.strictEqual(queueOf(rows, "1"), "baixar");
    assert.match(queueSummary(rows.find(r => r.os === "1")), /Reparo concluído no GSPN/);
    assert.strictEqual(queueOf(rows, "2"), "rota");
    // Com pendência lançada no SmartOS, segue a regra de sempre.
    assert.strictEqual(queueOf(rows, "3"), "retorno");
});

test("planilha: coluna da rota de entrega só quando ela está ativa (a ativa vence a finalizada)", () => {
    const rows = buildQueue(
        [open("1"), open("2")],
        [],
        [],
        [
            route("Entrega W49", 9, [{ serviceOrder: "1" }, { serviceOrder: "2" }], { kind: "delivery", isActive: false }),
            route("W51 - ENTREGA RECIFE", 2, [{ serviceOrder: "1" }], { kind: "delivery", isActive: true }),
        ], now,
    );
    const sheet = queueSheet(rows);
    const col = sheet.headers.indexOf("Rota de entrega (ativa)");
    assert.ok(col > 0);
    const valueOf = os => sheet.rows[rows.findIndex(r => r.os === os)].values[col];
    assert.strictEqual(valueOf("1"), "W51 - ENTREGA RECIFE");
    assert.strictEqual(valueOf("2"), "");
    assert.strictEqual(rows.find(r => r.os === "2").deliveryRouteName, "Entrega W49");
    assert.strictEqual(sheet.headers.length, sheet.widths.length);
});

test("dia da rota já passado sem atendimento conta como atraso, mesmo com o GSPN em dia", () => {
    const rows = buildQueue(
        [open("1", { appointmentDate: "12/12/2026" }), open("2", { appointmentDate: "15/12/2026" }), open("3", { appointmentDate: "13/12/2026" })],
        [],
        [
            route("R", 5, [{ serviceOrder: "1", firstVisitDate: "11/12/2026" }, { serviceOrder: "2", firstVisitDate: "09/12/2026" }, { serviceOrder: "3", firstVisitDate: "13/12/2026" }]),
        ], [], now,
    );
    const late = os => rows.find(r => r.os === os).lateDays;
    assert.strictEqual(queueOf(rows, "1"), "data");
    assert.strictEqual(late("1"), 1);   // rota 11/12, GSPN 12/12 (hoje): 1 dia
    assert.strictEqual(queueOf(rows, "2"), "data");
    assert.strictEqual(late("2"), 3);   // rota 09/12 já passou; GSPN no futuro
    assert.strictEqual(queueOf(rows, "3"), "em_rota");
    assert.strictEqual(late("3"), 0);   // visita amanhã: em dia
});
