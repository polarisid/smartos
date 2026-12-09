const test = require("node:test");
const assert = require("node:assert/strict");
const { loadTs } = require("./loadTs");

const lib = loadTs("src/lib/vehicleChecklist.ts");

const all = { km: "a", frente: "b", lateral_esq: "c", lateral_dir: "d", traseira: "e", cabine: "f" };

test("são 6 fotos obrigatórias: km, frente, duas laterais, traseira e cabine", () => {
    assert.deepEqual(lib.CHECKLIST_SLOTS.map(s => s.key), ["km", "frente", "lateral_esq", "lateral_dir", "traseira", "cabine"]);
});

test("missingSlots: o que falta, na ordem do checklist", () => {
    assert.deepEqual(lib.missingSlots({}), ["km", "frente", "lateral_esq", "lateral_dir", "traseira", "cabine"]);
    assert.deepEqual(lib.missingSlots({ ...all, frente: undefined, cabine: "" }), ["frente", "cabine"]);
    assert.deepEqual(lib.missingSlots(all), []);
});

test("missingSummary: texto para a tela", () => {
    assert.equal(lib.missingSummary(all), "");
    assert.equal(lib.missingSummary({ ...all, cabine: undefined }), "Falta 1 foto: Cabine");
    assert.equal(lib.missingSummary({ ...all, frente: undefined, traseira: undefined }), "Faltam 2 fotos: Frente, Traseira");
});

test("photoPath: pasta da unidade primeiro (é o que a política do bucket confere)", () => {
    const t = { unidadeId: "u1", vehicleId: "v1", kmLogId: "k1", phase: "retirada" };
    assert.equal(lib.photoPath(t, "frente"), "u1/v1/k1/retirada-frente.jpg");
    assert.equal(lib.photoPath({ ...t, unidadeId: null, phase: "devolucao" }, lib.extraName(0)), "sem-unidade/v1/k1/devolucao-extra-1.jpg");
});

test("checklistState: em uso, concluído, sem fotos e uso antigo", () => {
    const open = { logDate: "2026-12-10", takenAt: "2026-12-10T11:00:00.000Z" };
    const closed = { ...open, odometerEnd: 100 };
    assert.deepEqual(lib.checklistState(open, { retirada: {} }), { retirada: "ok", devolucao: "pendente" });
    assert.deepEqual(lib.checklistState(closed, { retirada: {}, devolucao: {} }), { retirada: "ok", devolucao: "ok" });
    assert.deepEqual(lib.checklistState(closed, { retirada: {} }), { retirada: "ok", devolucao: "sem_fotos" });
    assert.deepEqual(lib.checklistState(closed, {}), { retirada: "sem_fotos", devolucao: "sem_fotos" });
    // uso anterior ao primeiro checklist: não cobra foto
    const old = { logDate: "2026-11-01", odometerEnd: 50 };
    assert.deepEqual(lib.checklistState(old, {}, "2026-12-09T10:00:00.000Z"), { retirada: "antes", devolucao: "antes" });
    assert.deepEqual(lib.checklistState(open, {}, "2026-12-09T10:00:00.000Z"), { retirada: "sem_fotos", devolucao: "pendente" });
});

test("groupByKmLog: junta retirada e devolução do mesmo uso", () => {
    const m = lib.groupByKmLog([
        { id: "1", kmLogId: "k1", phase: "retirada" }, { id: "2", kmLogId: "k1", phase: "devolucao" }, { id: "3", kmLogId: "k2", phase: "retirada" },
    ]);
    assert.equal(m.get("k1").devolucao.id, "2");
    assert.equal(m.get("k2").devolucao, undefined);
});
