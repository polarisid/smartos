const test = require("node:test");
const assert = require("node:assert");
const { loadTs } = require("./loadTs");

const { buildReorderReason, parseReorderReason, defectivePartsText, pendingLabel } = loadTs("src/lib/pendingReason.ts");

test("repedido: monta e lê de volta, com cada trecho opcional", () => {
    const full = { part: "DA97-19114A", defective: true, extra: "Duto de secagem" };
    const text = buildReorderReason(full);
    assert.strictEqual(text, "Repedido (DA97-19114A) · Peça nova com defeito · Outra peça: Duto de secagem");
    assert.deepStrictEqual(parseReorderReason(text), full);
    assert.strictEqual(buildReorderReason({ extra: "  Duto de\nsecagem " }), "Repedido · Outra peça: Duto de secagem");
    assert.strictEqual(buildReorderReason({ part: "BN44-1" }), "Repedido (BN44-1)");
    assert.strictEqual(buildReorderReason({ defective: true }), "Repedido");
    assert.deepStrictEqual(parseReorderReason("Repedido (BN44-1)"), { part: "BN44-1", defective: false, extra: "" });
    assert.strictEqual(parseReorderReason("Remarcação"), null);
});

test("defeito: só a peça marcada, nunca o que foi escrito em 'outra peça'", () => {
    assert.strictEqual(defectivePartsText("Repedido (AA-1) · Peça nova com defeito · Outra peça: BB-2"), "AA-1");
    assert.strictEqual(defectivePartsText("Repedido (AA-1) · Outra peça: BB-2"), "");
    assert.strictEqual(defectivePartsText("Peça nova com defeito (AA-1)"), "Peça nova com defeito (AA-1)");
    assert.strictEqual(defectivePartsText("Ausente"), "");
});

test("texto da OS", () => {
    assert.strictEqual(pendingLabel("Repedido (AA-1) · Outra peça: duto (cinza)"), "Repedido (Peça: AA-1) · Outra peça: duto (cinza)");
    assert.strictEqual(pendingLabel("Repedido · Outra peça: duto"), "Repedido · Outra peça: duto");
    assert.strictEqual(pendingLabel("Peça nova com defeito (AA-1)"), "Peça nova com defeito (Peça: AA-1)");
    assert.strictEqual(pendingLabel("Outro (voltar sexta)"), "Outro (voltar sexta)");
});
