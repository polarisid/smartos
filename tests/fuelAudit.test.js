const test = require("node:test");
const assert = require("node:assert/strict");
const { loadTs } = require("./loadTs");

const lib = loadTs("src/lib/fuelAudit.ts");

const car = (over = {}) => ({ id: "v1", plate: "ABC1D23", fuelType: "gasolina", avgKml: 10, tankLiters: 50, isActive: true, ownership: "propria", ...over });
let seq = 0;
const fill = (over = {}) => {
    seq++;
    return { id: `f${seq}`, vehicleId: "v1", fuelDate: "2026-12-01", createdAt: `2026-12-01T10:${String(seq).padStart(2, "0")}:00Z`, odometerKm: 1000, liters: 40, totalValue: 240, fuelType: "gasolina", fullTank: true, createdBy: "u1", createdByName: "Ana", ...over };
};
const fleet = (v = car()) => new Map([[v.id, v]]);
const codes = (flags, log) => (flags.get(log.id) || []).map(f => f.code);

test("consumo dentro da curva não gera ressalva; abaixo da tolerância gera", () => {
    const a = fill({ odometerKm: 1000 });
    const ok = fill({ odometerKm: 1360, liters: 40, totalValue: 241, fuelDate: "2026-12-03" }); // 9 km/l, 10% pior
    const bad = fill({ odometerKm: 1640, liters: 40, totalValue: 242, fuelDate: "2026-12-05" }); // 7 km/l, 30% pior
    const flags = lib.auditFuelLogs([a, ok, bad], fleet());
    assert.deepEqual(codes(flags, ok), []);
    assert.deepEqual(codes(flags, bad), ["consumo"]);
    // tolerância própria do veículo
    assert.deepEqual(codes(lib.auditFuelLogs([a, ok, bad], fleet(car({ kmlTolerancePct: 35 }))), bad), []);
});

test("flex: etanol é comparado com a referência de etanol", () => {
    const v = car({ fuelType: "flex", avgKml: 10, avgKmlEthanol: 7 });
    const a = fill({ odometerKm: 1000, fuelType: "etanol" });
    const b = fill({ odometerKm: 1280, fuelType: "etanol", fuelDate: "2026-12-03", totalValue: 241 }); // 7 km/l
    assert.deepEqual(codes(lib.auditFuelLogs([a, b], fleet(v)), b), []);
});

test("tanque, hodômetro voltando, pouco km e lançamento repetido", () => {
    const a = fill({ odometerKm: 1000 });
    const big = fill({ odometerKm: 1700, liters: 70, totalValue: 420, fuelDate: "2026-12-02" });
    const back = fill({ odometerKm: 1500, liters: 10, totalValue: 60, fuelDate: "2026-12-04", fullTank: false });
    const near = fill({ odometerKm: 1510, liters: 30, totalValue: 180, fuelDate: "2026-12-05", fullTank: false });
    const dup = fill({ odometerKm: 1900, liters: 30, totalValue: 180, fuelDate: "2026-12-05", fullTank: false });
    const flags = lib.auditFuelLogs([a, big, back, near, dup], fleet());
    assert.ok(codes(flags, big).includes("tanque"));
    assert.ok(codes(flags, back).includes("km_menor"));
    assert.ok(codes(flags, near).includes("km_curto"));
    assert.ok(codes(flags, dup).includes("duplicado"));
    assert.ok(!codes(flags, near).includes("duplicado"));
});

test("preço por litro muito acima do normal", () => {
    const logs = [1, 2, 3].map(i => fill({ vehicleId: "x", odometerKm: i * 500, liters: 10, totalValue: 60 + i * 0.01, fuelDate: `2026-12-0${i}` }));
    const caro = fill({ odometerKm: 9000, liters: 10, totalValue: 75, fuelDate: "2026-12-05" });
    assert.deepEqual(codes(lib.auditFuelLogs([...logs, caro], fleet()), caro), ["preco"]);
});

test("IA: diverge do painel e do cupom; foto obrigatória ausente", () => {
    const log = fill({
        panelPath: "p", receiptPath: "r", proofRequired: true, aiCheckedAt: "x", odometerKm: 45320, liters: 40, totalValue: 240,
        aiReading: { panel: { isDashboard: true, odometerKm: 45230 }, receipt: { isReceipt: true, liters: 30, totalValue: 180, date: "2026-11-20", plate: "XYZ-9999" } },
    });
    assert.deepEqual(codes(lib.auditFuelLogs([log], fleet()), log), ["km_painel", "litros_cupom", "valor_cupom", "data_cupom", "placa_cupom"]);

    const semFoto = fill({ proofRequired: true });
    assert.deepEqual(codes(lib.auditFuelLogs([semFoto], fleet()), semFoto), ["sem_foto"]);

    const certo = fill({
        panelPath: "p", receiptPath: "r", aiCheckedAt: "x",
        aiReading: { panel: { isDashboard: true, odometerKm: 1002 }, receipt: { isReceipt: true, liters: 40.1, totalValue: 240, plate: "abc-1d23" } },
    });
    const flags = lib.auditFuelLogs([certo], fleet());
    assert.deepEqual(codes(flags, certo), []);
    assert.equal(lib.reviewState(certo, flags.get(certo.id)), "ok");
    assert.equal(lib.reviewState({ ...certo, aiCheckedAt: undefined }, undefined), "aguardando_ia");
});

test("cupom e foto reaproveitados são acusados no mais novo", () => {
    const base = { panelPath: "p", receiptPath: "r", aiCheckedAt: "x", receiptHash: "abc", aiReading: { panel: { isDashboard: true, odometerKm: 1000 }, receipt: { isReceipt: true, liters: 40, documentKey: "123456789" } } };
    const a = fill(base);
    const b = fill({ ...base, vehicleId: "v2" });
    const flags = lib.auditFuelLogs([a, b], fleet());
    assert.deepEqual(codes(flags, a), []);
    assert.deepEqual(codes(flags, b), ["cupom_repetido", "foto_repetida"]);
});

test("chave da NFC-e: QR Code vale para repetição, mês diferente e chave impressa diferente", () => {
    const keyLib = require("./loadTs").loadTs("src/lib/nfceKey.ts");
    const withDv = b => b + keyLib.accessKeyCheckDigit(b);
    const dez = withDv("28261212345678000190650010000012341" + "12345678"); // SE, 12/2026
    const outra = withDv("28261212345678000190650010000099991" + "12345678");
    const jan = withDv("28270112345678000190650010000012341" + "12345678"); // 01/2027
    const base = { panelPath: "p", receiptPath: "r", aiCheckedAt: "x", aiReading: { panel: { isDashboard: true, odometerKm: 1000 }, receipt: { isReceipt: true, liters: 40 } } };

    // Um lançamento com a chave pelo QR, outro só com a chave lida pela IA (com espaços): é a mesma nota.
    const a = fill({ ...base, receiptNfce: { key: dez } });
    const b = fill({ ...base, vehicleId: "v2", aiReading: { ...base.aiReading, receipt: { isReceipt: true, liters: 40, documentKey: keyLib.formatAccessKey(dez) } } });
    let flags = lib.auditFuelLogs([a, b], fleet());
    assert.deepEqual(codes(flags, a), []);
    assert.deepEqual(codes(flags, b), ["cupom_repetido"]);

    // QR de uma nota, chave impressa de outra.
    const c = fill({ ...base, receiptNfce: { key: dez }, aiReading: { ...base.aiReading, receipt: { isReceipt: true, liters: 40, documentKey: outra } } });
    assert.deepEqual(codes(lib.auditFuelLogs([c], fleet()), c), ["chave_diferente"]);

    // Nota de janeiro num abastecimento de dezembro.
    const d = fill({ ...base, receiptNfce: { key: jan } });
    assert.deepEqual(codes(lib.auditFuelLogs([d], fleet()), d), ["nota_outro_mes"]);
});

test("relatório por técnico: médias, e trecho dividido entre pessoas não entra no km/l", () => {
    const a = fill({ odometerKm: 1000 });
    const b = fill({ odometerKm: 1320, fuelDate: "2026-12-03", totalValue: 244 }); // Ana: 8 km/l
    const c = fill({ odometerKm: 1720, fuelDate: "2026-12-05", totalValue: 236, createdBy: "u2", createdByName: "Beto" }); // trecho misto
    const logs = [a, b, c];
    const rows = lib.summarizeFuel({
        logs, periodIds: new Set(logs.map(l => l.id)), vehicles: fleet(), flags: lib.auditFuelLogs(logs, fleet()),
        group: l => lib.fuelPerson(l, new Map()), wholeSegmentOnly: true,
    });
    const ana = rows.find(r => r.label === "Ana");
    const beto = rows.find(r => r.label === "Beto");
    assert.equal(ana.count, 2);
    assert.equal(ana.avgValue, 242);
    assert.equal(ana.kml, 8);
    assert.equal(Math.round(ana.excess * 100), 25); // gastou 40 L onde esperava 32
    assert.equal(beto.count, 1);
    assert.equal(beto.kml, null);
});

test("normalizeFuelReading limpa o que vier estranho", () => {
    const r = lib.normalizeFuelReading({
        panel: { isDashboard: true, odometerKm: "45.230" },
        receipt: { isReceipt: true, liters: "35,12", totalValue: 210.5, fuelType: "Etanol", date: "05/12/2026", documentKey: "123" },
    }, { panel: true, receipt: true });
    assert.equal(r.panel.odometerKm, 45230);
    assert.deepEqual(r.receipt, { isReceipt: true, liters: 35.12, totalValue: 210.5, fuelType: "etanol" });
    assert.deepEqual(lib.normalizeFuelReading(null, { panel: true, receipt: false }), { panel: { isDashboard: false } });
});

test("painel antes e depois: km igual, marcador subindo e fotos na ordem não geram ressalva", () => {
    const times = { painel: "2026-12-01T10:00:00Z", painel_depois: "2026-12-01T10:06:00Z", cupom: "2026-12-01T10:07:00Z" };
    const log = fill({
        odometerKm: 1000, proofRequired: true, panelPath: "p", panelAfterPath: "pd", receiptPath: "c", photoTimes: times,
        panelHash: "h1", panelAfterHash: "h2", receiptHash: "h3",
        aiReading: { panel: { isDashboard: true, odometerKm: 1000, fuelLevel: 0.2 }, panelAfter: { isDashboard: true, odometerKm: 1000, fuelLevel: 1 }, receipt: { isReceipt: true, liters: 40, totalValue: 240 } },
    });
    assert.deepEqual(codes(lib.auditFuelLogs([log], fleet()), log), []);
});

test("painel antes e depois: marcador parado, km diferente, mesma foto e ordem trocada", () => {
    // Sem cupom lido e sem exigir foto: só as regras do painel entram.
    const base = { panelPath: "p", panelAfterPath: "pd" };
    const stuck = fill({ ...base, aiReading: { panel: { isDashboard: true, odometerKm: 1000, fuelLevel: 0.5 }, panelAfter: { isDashboard: true, odometerKm: 1000, fuelLevel: 0.55 } } });
    assert.ok(codes(lib.auditFuelLogs([stuck], fleet()), stuck).includes("marcador"));

    const notFull = fill({ ...base, aiReading: { panel: { isDashboard: true, odometerKm: 1000, fuelLevel: 0.25 }, panelAfter: { isDashboard: true, odometerKm: 1000, fuelLevel: 0.6 } } });
    assert.deepEqual(codes(lib.auditFuelLogs([notFull], fleet()), notFull), ["marcador_cheio"]);
    const partial = fill({ ...base, fullTank: false, aiReading: notFull.aiReading });
    assert.deepEqual(codes(lib.auditFuelLogs([partial], fleet()), partial), []);

    const otherCar = fill({ ...base, aiReading: { panel: { isDashboard: true, odometerKm: 1000 }, panelAfter: { isDashboard: true, odometerKm: 1800 } } });
    assert.deepEqual(codes(lib.auditFuelLogs([otherCar], fleet()), otherCar), ["km_antes_depois"]);

    const same = fill({ ...base, panelHash: "x", panelAfterHash: "x" });
    assert.ok(codes(lib.auditFuelLogs([same], fleet()), same).includes("fotos_iguais"));

    const swapped = fill({ ...base, photoTimes: { painel: "2026-12-01T10:10:00Z", painel_depois: "2026-12-01T10:00:00Z" } });
    assert.deepEqual(codes(lib.auditFuelLogs([swapped], fleet()), swapped), ["ordem_fotos"]);
    const far = fill({ ...base, photoTimes: { painel: "2026-12-01T07:00:00Z", painel_depois: "2026-12-01T10:00:00Z" } });
    assert.deepEqual(codes(lib.auditFuelLogs([far], fleet()), far), ["fotos_distantes"]);
});

test("foto do painel depois só é exigida nos lançamentos novos (com hora das fotos)", () => {
    const old = fill({ proofRequired: true, panelPath: "p", receiptPath: "c" });
    assert.deepEqual(codes(lib.auditFuelLogs([old], fleet()), old), []);
    const fresh = fill({ proofRequired: true, panelPath: "p", receiptPath: "c", photoTimes: { painel: "2026-12-01T10:00:00Z", cupom: "2026-12-01T10:05:00Z" } });
    const flags = lib.auditFuelLogs([fresh], fleet()).get(fresh.id);
    assert.deepEqual(flags.map(f => f.code), ["sem_foto"]);
    assert.equal(flags[0].message, "Sem foto do painel depois");
    const none = fill({ proofRequired: true, photoTimes: {} });
    assert.equal(lib.auditFuelLogs([none], fleet()).get(none.id)[0].message, "Sem foto do painel antes, do painel depois e do cupom");
});

test("foto do painel depois repetida de outro abastecimento é acusada", () => {
    const a = fill({ panelAfterHash: "z" });
    const b = fill({ odometerKm: 1400, fuelDate: "2026-12-04", totalValue: 241, panelAfterHash: "z" });
    assert.ok(codes(lib.auditFuelLogs([a, b], fleet()), b).includes("foto_repetida"));
});

test("leitura da IA: marcador de 0 a 1, porcentagem e vazio", () => {
    const r = lib.normalizeFuelReading(
        { panel: { isDashboard: true, odometerKm: "45.230", fuelLevel: 25 }, panelAfter: { isDashboard: true, odometerKm: 45230, fuelLevel: 0 } },
        { panel: true, panelAfter: true, receipt: false },
    );
    assert.deepEqual(r.panel, { isDashboard: true, odometerKm: 45230, fuelLevel: 0.25 });
    assert.deepEqual(r.panelAfter, { isDashboard: true, odometerKm: 45230, fuelLevel: 0 });
    const junk = lib.normalizeFuelReading({ panel: { isDashboard: true, fuelLevel: "muito" } }, { panel: true, receipt: false });
    assert.deepEqual(junk.panel, { isDashboard: true });
    assert.equal(lib.normalizeFuelReading({}, { panel: true, receipt: false }).panelAfter, undefined);
});
