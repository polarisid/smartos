const test = require("node:test");
const assert = require("node:assert/strict");
const { loadTs } = require("./loadTs");

const lib = loadTs("src/lib/vehicleOccurrences.ts");

const occ = (over = {}) => ({ id: "o", vehicleId: "v1", category: "avaria", severity: "baixa", description: "Risco na porta", occurredAt: "2026-11-10T14:00:00.000Z", status: "aberta", ...over });

test("duração: minutos, horas e dias", () => {
    assert.equal(lib.formatDuration(0), "0 min");
    assert.equal(lib.formatDuration(-5), "0 min");
    assert.equal(lib.formatDuration(NaN), "0 min");
    assert.equal(lib.formatDuration(45), "45 min");
    assert.equal(lib.formatDuration(60), "1h");
    assert.equal(lib.formatDuration(135), "2h 15min");
    assert.equal(lib.formatDuration(24 * 60), "1 dia");
    assert.equal(lib.formatDuration(27 * 60), "1 dia 3h");
    assert.equal(lib.formatDuration(50 * 60), "2 dias 2h");
});

test("posse: em uso conta até agora; devolvida usa o horário da devolução e o km rodado", () => {
    const now = new Date("2026-11-10T18:30:00.000Z");
    const open = lib.possessionSummary({ logDate: "2026-11-10", odometerStart: 1000, takenAt: "2026-11-10T16:00:00.000Z" }, now);
    assert.equal(open.minutes, 150);
    assert.equal(open.label, "2h 30min");
    assert.equal(open.km, undefined);

    const done = lib.possessionSummary({ logDate: "2026-11-10", odometerStart: 1000, odometerEnd: 1087, takenAt: "2026-11-10T12:00:00.000Z", returnedAt: "2026-11-10T13:10:00.000Z" }, now);
    assert.equal(done.label, "1h 10min");
    assert.equal(done.km, 87);

    // sem horário exato (registro antigo): vale o dia do registro, nunca negativo
    const old = lib.possessionSummary({ logDate: "2026-11-11", odometerStart: 5 }, now);
    assert.equal(old.minutes, 0);
});

test("resumo: urgentes são só as graves ainda não resolvidas", () => {
    const s = lib.occurrenceSummary([
        occ({ severity: "alta" }),
        occ({ severity: "alta", status: "em_analise" }),
        occ({ severity: "alta", status: "resolvida" }),
        occ({ severity: "media" }),
    ]);
    assert.deepEqual(s, { open: 2, inAnalysis: 1, resolved: 1, total: 4, urgent: 2 });
});

test("ordenação: pendentes graves primeiro, resolvidas por último", () => {
    const out = lib.sortOccurrences([
        occ({ id: "res", severity: "alta", status: "resolvida" }),
        occ({ id: "baixa-nova", severity: "baixa", occurredAt: "2026-11-12T10:00:00.000Z" }),
        occ({ id: "alta", severity: "alta", occurredAt: "2026-11-01T10:00:00.000Z" }),
        occ({ id: "baixa-velha", severity: "baixa", occurredAt: "2026-11-02T10:00:00.000Z" }),
    ]);
    assert.deepEqual(out.map(o => o.id), ["alta", "baixa-nova", "baixa-velha", "res"]);
});

test("filtro: situação, veículo, tipo e busca (inclui placa e motorista)", () => {
    const list = [
        occ({ id: "a", vehicleId: "v1", createdByName: "Carlos" }),
        occ({ id: "b", vehicleId: "v2", category: "pneu", status: "resolvida", description: "Furou na estrada" }),
        occ({ id: "c", vehicleId: "v2", status: "em_analise", severity: "alta" }),
    ];
    const label = id => (id === "v1" ? "AAA1A11" : "BBB2B22");
    assert.deepEqual(lib.filterOccurrences(list, { status: "pendentes" }, label).map(o => o.id), ["a", "c"]);
    assert.deepEqual(lib.filterOccurrences(list, { status: "resolvida" }, label).map(o => o.id), ["b"]);
    assert.deepEqual(lib.filterOccurrences(list, { vehicleId: "v2", severity: "alta" }, label).map(o => o.id), ["c"]);
    assert.deepEqual(lib.filterOccurrences(list, { category: "pneu" }, label).map(o => o.id), ["b"]);
    assert.deepEqual(lib.filterOccurrences(list, { search: "carlos" }, label).map(o => o.id), ["a"]);
    assert.deepEqual(lib.filterOccurrences(list, { search: "bbb2" }, label).map(o => o.id), ["b", "c"]);
    assert.deepEqual(lib.filterOccurrences(list, { search: "estrada" }, label).map(o => o.id), ["b"]);
});

test("erros do banco viram mensagem amigável; erro desconhecido não", () => {
    assert.match(lib.driverErrorMessage({ message: "VEICULO_EM_USO: este veículo já está com outro motorista" }), /outro motorista/);
    assert.match(lib.driverErrorMessage(new Error("MOTORISTA_COM_VEICULO: devolva")), /Devolva/);
    assert.match(lib.driverErrorMessage({ message: "OCORRENCIA_SEM_POSSE: x" }), /está com você/);
    assert.equal(lib.driverErrorMessage({ message: "algo qualquer" }), undefined);
    assert.equal(lib.driverErrorMessage(null), undefined);
});

test("descrição: limpa espaços e limita o tamanho", () => {
    assert.equal(lib.cleanDescription("  risco   na \n porta  "), "risco na porta");
    assert.equal(lib.cleanDescription(undefined), "");
    assert.equal(lib.cleanDescription("x".repeat(1500)).length, 1000);
});

test("planilha: uma linha por ocorrência, cor pela situação/gravidade", () => {
    const sheet = lib.occurrencesSheet(
        [occ({ id: "a", severity: "alta", createdByName: "Carlos", odometerKm: 1200 }), occ({ id: "b", status: "resolvida", resolutionNote: "Trocado" })],
        () => "AAA1A11",
    );
    assert.equal(sheet.rows.length, 2);
    assert.ok(sheet.rows.every(r => r.values.length === sheet.headers.length));
    assert.equal(sheet.rows[0].tone, "red");
    assert.equal(sheet.rows[1].tone, "green");
    assert.equal(sheet.rows[0].values[1], "AAA1A11");
    assert.equal(sheet.rows[0].values[3], "Avaria / dano");
});
