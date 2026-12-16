const test = require("node:test");
const assert = require("node:assert/strict");
const { loadTs } = require("./loadTs");

const { bulkRows } = loadTs("src/lib/bulkConfirmation.ts");

const base = { consumerName: "Maria", city: "Aracaju", firstVisitDate: "14/12/2026", turn: "M" };

test("envio em massa: só quem ainda não recebeu, com celular e data", () => {
    const stops = [
        { ...base, serviceOrder: "1" },
        { ...base, serviceOrder: "2", messageStatus: "sent" },
        { ...base, serviceOrder: "3", messageStatus: "confirmed" },
        { ...base, serviceOrder: "4" },
        { ...base, serviceOrder: "5", firstVisitDate: "" },
        { ...base, serviceOrder: "6", isReallocated: true },
        { ...base, serviceOrder: "1" },
        { ...base, serviceOrder: "7" },
    ];
    const phones = {
        "1": { telefone: "(79) 3211-0000 / (79) 99999-1111", telefones: [] },
        "4": { telefone: "(79) 3211-0000", telefones: [] },
        "7": { telefone: null, telefones: ["79988887777"] },
    };
    const rows = bulkRows(stops, phones);
    assert.deepEqual(rows.map(r => [r.os, r.skip, r.phone]), [
        ["1", null, "79999991111"],
        ["2", "ja_enviada", null],
        ["3", "confirmada", null],
        ["4", "sem_celular", null],
        ["5", "falta_data", null],
        ["6", "realocada", null],
        ["1", "repetida", "79999991111"],
        ["7", null, "79988887777"],
    ]);
    assert.equal(rows[0].date, "14/12/2026");
    assert.equal(rows[0].period, "manhã");
});

test("envio em massa: cada linha traz o tipo de serviço e o modelo sugerido", () => {
    const stops = [{ ...base, serviceOrder: "1", ts: "IH" }, { ...base, serviceOrder: "2", ts: "RH" }, { ...base, serviceOrder: "3", ts: "" }];
    assert.deepEqual(bulkRows(stops, {}).map(r => [r.serviceType, r.kind]), [["IH", "visita"], ["RH", "coleta"], ["", "visita"]]);
    assert.deepEqual(bulkRows(stops, {}, s => s.ts || "RH").map(r => r.kind), ["visita", "coleta", "coleta"]);
});
