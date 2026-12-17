const test = require("node:test");
const assert = require("node:assert");
const { loadTs } = require("./loadTs");

const { ageBucket, lateBand, contactState, treatmentsByOs, trackRows, matchesTrackFilters, trackingSummary, STALE_DAYS } = loadTs("src/lib/osTracking.ts");

const now = new Date(2026, 11, 15, 10);
const at = (d, h = 12) => new Date(2026, 11, d, h);
const tr = (os, day, extra = {}) => ({ id: `${os}-${day}`, osNumber: os, kind: "contato", createdAt: at(day), createdByName: "Ana", ...extra });
const row = (os, queue, extra = {}) => ({ os, queue, requestDate: "01/12/2026", lateDays: 0, agingDays: 5, route: null, visits: [], visitIso: null, ...extra });

test("faixas de idade e de atraso", () => {
    assert.strictEqual(ageBucket(0), "0_7");
    assert.strictEqual(ageBucket(7), "0_7");
    assert.strictEqual(ageBucket(8), "8_15");
    assert.strictEqual(ageBucket(30), "16_30");
    assert.strictEqual(ageBucket(31), "31_mais");
    assert.strictEqual(ageBucket(undefined), "sem");
    assert.strictEqual(lateBand(null), "sem_data");
    assert.strictEqual(lateBand(0), "em_dia");
    assert.strictEqual(lateBand(3), "1_3");
    assert.strictEqual(lateBand(7), "4_7");
    assert.strictEqual(lateBand(8), "8_mais");
});

test("situação de contato: última tratativa, parada e retorno vencido", () => {
    const byOs = treatmentsByOs([tr("1", 10), tr("1", 14, { nextContactDate: "2026-12-15" }), tr("2", 15 - STALE_DAYS)]);
    const one = contactState({ queue: "rota", requestIso: "2026-12-01" }, byOs.get("1"), now);
    assert.strictEqual(one.last.id, "1-14");
    assert.strictEqual(one.daysSince, 1);
    assert.strictEqual(one.due, true);
    assert.strictEqual(one.stale, false);

    assert.strictEqual(contactState({ queue: "rota" }, byOs.get("2"), now).stale, true);
    assert.strictEqual(contactState({ queue: "rota" }, undefined, now).stale, true);
    // Em rota já está programada: não cobra tratativa.
    assert.strictEqual(contactState({ queue: "em_rota" }, undefined, now).stale, false);
});

test("tratativa de antes da solicitação (abertura anterior) não conta", () => {
    const byOs = treatmentsByOs([tr("1", 5)]);
    const st = contactState({ queue: "retorno", requestIso: "2026-12-10" }, byOs.get("1"), now);
    assert.strictEqual(st.last, undefined);
    assert.strictEqual(st.stale, true);
});

test("número da OS com zeros e espaços casa com a tratativa", () => {
    const rows = trackRows([row("4176084928", "rota")], treatmentsByOs([tr(" 04176084928", 15)]), now);
    assert.strictEqual(rows[0].contact.daysSince, 0);
});

test("filtros extras", () => {
    const rows = trackRows([
        row("1", "rota", { engineer: "JOAO", phone: "79 99999-0000", lateDays: 9, agingDays: 40 }),
        row("4", "rota", { phone: "79 99999-1111" }),
        row("2", "retorno", { phone: "79 3222-0000", route: { name: "R1" } }),
        row("3", "em_rota", { engineer: "JOAO" }),
    ], treatmentsByOs([tr("2", 15, { nextContactDate: "2026-12-14" }), tr("4", 10)]), now);
    const pick = f => rows.filter(r => matchesTrackFilters(f, r)).map(r => r.os);
    assert.deepStrictEqual(pick({ engineer: "JOAO" }), ["1", "3"]);
    assert.deepStrictEqual(pick({ engineer: "__none" }), ["4", "2"]);
    assert.deepStrictEqual(pick({ route: "R1" }), ["2"]);
    assert.deepStrictEqual(pick({ route: "__none" }), ["1", "4", "3"]);
    assert.deepStrictEqual(pick({ late: "8_mais" }), ["1"]);
    assert.deepStrictEqual(pick({ age: "31_mais" }), ["1"]);
    // Filtro manual: em rota (3) também entra; vindo do painel (actionOnly), só as filas que pedem ação.
    assert.deepStrictEqual(pick({ contact: "nunca" }), ["1", "3"]);
    assert.deepStrictEqual(pick({ contact: "nunca", actionOnly: true }), ["1"]);
    // Parada = já tratada e esfriou; a nunca tratada (1) fica no filtro "nunca".
    assert.deepStrictEqual(pick({ contact: "parada" }), ["4"]);
    assert.deepStrictEqual(pick({ contact: "parada", actionOnly: true }), ["4"]);
    assert.deepStrictEqual(pick({ contact: "retornar" }), ["2"]);
    assert.deepStrictEqual(pick({ noPhone: true }), ["3"]);
    assert.deepStrictEqual(pick({ noMobile: true }), ["2", "3"]);
});

test("painel: totais, matriz fila x idade, grupos e tratativas por pessoa", () => {
    const treatments = [tr("2", 15), tr("2", 13, { createdByName: "Bia" }), tr("9", 1)];
    const rows = trackRows([
        row("1", "rota", { engineer: "JOAO", city: "Aracaju", lateDays: 2, agingDays: 40 }),
        row("2", "retorno", { city: "aracaju", agingDays: 10 }),
        row("3", "em_rota", { engineer: "JOAO", city: "Lagarto", agingDays: undefined }),
    ], treatmentsByOs(treatments), now);
    const s = trackingSummary(rows, treatments, now);
    assert.strictEqual(s.total, 3);
    assert.strictEqual(s.needAction, 2);
    assert.strictEqual(s.late, 1);
    assert.strictEqual(s.over30, 1);
    assert.strictEqual(s.avgAging, 25);
    assert.strictEqual(s.neverTreated, 1);
    assert.strictEqual(s.stale, 0);
    assert.strictEqual(s.treatedToday, 1);
    assert.strictEqual(s.matrix.rota["31_mais"], 1);
    assert.strictEqual(s.matrix.retorno["8_15"], 1);
    assert.strictEqual(s.matrix.em_rota.sem, 1);
    assert.deepStrictEqual(s.byEngineer.map(g => [g.label, g.total]), [["JOAO", 2], ["Sem técnico", 1]]);
    // Cidade sem diferenciar maiúscula.
    assert.deepStrictEqual(s.byCity.map(g => [g.label, g.total, g.late]), [["Aracaju", 2, 1], ["Lagarto", 1, 0]]);
    // Tratativa de 14 dias atrás fica fora da semana.
    assert.deepStrictEqual(s.byUser, [{ name: "Ana", today: 1, week: 1 }, { name: "Bia", today: 0, week: 1 }]);
});

test("OS marcada como baixada/finalizada não conta como parada", () => {
    const byOs = treatmentsByOs([tr("1", 1, { kind: "finalizada" })]);
    const st = contactState({ queue: "baixar" }, byOs.get("1"), now);
    assert.strictEqual(st.last.kind, "finalizada");
    assert.strictEqual(st.stale, false);
});

test("filtro por tipo de serviço: vários tipos, sem diferenciar maiúscula, e OS sem tipo", () => {
    const rows = trackRows([row("1", "rota", { serviceType: "IH" }), row("2", "rota", { serviceType: "sh " }), row("3", "rota", { serviceType: "RH" }), row("4", "rota")], new Map(), now);
    const pick = f => rows.filter(r => matchesTrackFilters(f, r)).map(r => r.os);
    assert.deepStrictEqual(pick({ serviceTypes: ["IH", "SH"] }), ["1", "2"]);
    assert.deepStrictEqual(pick({ serviceTypes: ["__none"] }), ["4"]);
    assert.deepStrictEqual(pick({ serviceTypes: [] }), ["1", "2", "3", "4"]);
});

test("filtros de garantia, status e sub-status (vários de cada)", () => {
    const base = { queue: "rota", visitIso: null, lateDays: null, route: null, visits: [], contact: { last: null, daysSince: null, due: false, stale: true }, age: "0_7" };
    const rows = [
        { ...base, os: "1", warranty: "LP", status: "Pending", reason: "Parts" },
        { ...base, os: "2", warranty: "ow", status: "Repair Completed", reason: "" },
        { ...base, os: "3", status: "Pending", reason: "Customer" },
    ];
    const pick = f => rows.filter(r => matchesTrackFilters(f, r)).map(r => r.os);
    assert.deepStrictEqual(pick({ warranties: ["OW"] }), ["2"]);
    assert.deepStrictEqual(pick({ warranties: ["LP", "__none"] }), ["1", "3"]);
    assert.deepStrictEqual(pick({ statuses: ["Pending"] }), ["1", "3"]);
    assert.deepStrictEqual(pick({ reasons: ["Parts", "__none"] }), ["1", "2"]);
    assert.deepStrictEqual(pick({ statuses: ["Pending"], reasons: ["Customer"] }), ["3"]);
});
