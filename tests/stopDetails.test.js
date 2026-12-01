const test = require("node:test");
const assert = require("node:assert/strict");
const { loadTs } = require("./loadTs");

const { stopDetailFields, stopPartLines } = loadTs("src/lib/stopDetails.ts");

const base = {
    serviceOrder: "4177124612", ascJobNumber: "", consumerName: "", city: "", neighborhood: "", state: "", zipCode: "",
    model: "", turn: "", tat: "", requestDate: "", firstVisitDate: "", ts: "", warrantyType: "", productType: "", statusComment: "", parts: [],
};
const byLabel = fields => Object.fromEntries(fields.map(f => [f.label, f.value]));

test("detalhes da parada: só entram os campos preenchidos", () => {
    const fields = stopDetailFields({ ...base, consumerName: "  Maria  ", city: "Belém", state: "pa", zipCode: "66000-000" });
    assert.deepEqual(fields.map(f => f.label), ["Cliente", "Endereço", "CEP", "Tipo da parada"]);
    const v = byLabel(fields);
    assert.equal(v["Cliente"], "Maria");
    assert.equal(v["Endereço"], "Belém / PA");
    assert.equal(v["Tipo da parada"], "Padrão");
});

test("detalhes da parada: endereço completo, previsão e data vazia da planilha", () => {
    const v = byLabel(stopDetailFields({
        ...base, addressDetails: "Rua A, 10", neighborhood: "Centro", city: "Belém", state: "PA",
        firstVisitDate: "00/00/0000", turn: "Tarde", ts: "IH", warrantyType: "LP", stopType: "coleta", collectionType: "rma",
        model: "RT46", productType: "Refrigerador", ascJobNumber: "J1", statusComment: "Aguardando peça",
    }));
    assert.equal(v["Endereço"], "Rua A, 10, Centro, Belém / PA");
    assert.equal(v["Previsão"], "Tarde");
    assert.equal(v["Produto"], "RT46 · Refrigerador");
    assert.equal(v["Tipo da parada"], "Coleta");
    assert.equal(v["Tipo de coleta"], "RMA");
    assert.equal(v["Status ASC"], "Aguardando peça");

    const withDate = byLabel(stopDetailFields({ ...base, firstVisitDate: "02/12/2026", turn: "Manhã" }));
    assert.equal(withDate["Previsão"], "02/12/2026 - Manhã");
});

test("peças da parada em uma linha cada, com descrição e rastreio quando houver", () => {
    const lines = stopPartLines({ ...base, parts: [
        { code: "DB93-1", description: "Placa", quantity: 2, trackingCode: "BR123" },
        { code: "DB63-2", description: "", quantity: 1 },
    ] });
    assert.deepEqual(lines, ["DB93-1 x2 · Placa (rastreio BR123)", "DB63-2 x1"]);
    assert.deepEqual(stopPartLines({ ...base, parts: undefined }), []);
});
