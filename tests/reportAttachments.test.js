const test = require("node:test");
const assert = require("node:assert/strict");
const { loadTs } = require("./loadTs");

const lib = loadTs("src/lib/reportAttachments.ts");

test("PDF anexado: reconhece arquivo local e o já enviado", () => {
    assert.equal(lib.isPdfAttachment({ file: { type: "application/pdf", name: "laudo" } }), true);
    assert.equal(lib.isPdfAttachment({ file: { type: "", name: "Laudo.PDF" } }), true);
    assert.equal(lib.isPdfAttachment({ file: { type: "image/jpeg", name: "foto.jpg" } }), false);
    assert.equal(lib.isPdfAttachment({ path: "4176/rma_novo_abc.pdf" }), true);
    assert.equal(lib.isPdfAttachment({ url: "https://x/storage/v1/object/public/report-photos/4176/rma_novo_abc.pdf?t=1" }), true);
    assert.equal(lib.isPdfAttachment({ path: "4176/defeito_abc.jpg" }), false);
    assert.equal(lib.isPdfAttachment({}), false);
});

test("categorias do RMA", () => {
    assert.equal(lib.isRmaCategory("rma_novo"), true);
    assert.equal(lib.isRmaCategory("rma_antigo"), true);
    assert.equal(lib.isRmaCategory("produto_frontal"), false);
    assert.deepEqual(lib.RMA_CATEGORIES, ["rma_novo", "rma_antigo"]);
});

test("nome do PDF anexado", () => {
    assert.equal(lib.attachmentDisplayName({ file: { name: "laudo.pdf" } }), "laudo.pdf");
    assert.equal(lib.attachmentDisplayName({ path: "4176/rma_novo_x.pdf" }), "rma_novo_x.pdf");
});

test("coleta e troca: categorias dos slots, documentos e a que tipo cada foto pertence", () => {
    assert.deepEqual(lib.OLD_PRODUCT_SLOTS.map(s => s.key), ["antigo_frontal", "antigo_traseira", "antigo_serial"]);
    assert.deepEqual(lib.NEW_PRODUCT_SLOTS.map(s => s.key), ["novo_frontal", "novo_traseira", "novo_serial"]);
    for (const c of ["antigo_serial", "novo_frontal", "nota_fiscal", "carta_troca", "rma_novo"]) assert.equal(lib.isRmaCategory(c), true, c);
    for (const c of ["produto_serial", "defeito", "pos_reparo", "toString"]) assert.equal(lib.isRmaCategory(c), false, c);

    // troca: tudo da coleta/troca; coleta: só produto antigo e nota fiscal (sem kit novo nem carta de troca)
    assert.equal(lib.categoryBelongsToType("novo_serial", "rma"), true);
    assert.equal(lib.categoryBelongsToType("carta_troca", "rma"), true);
    assert.equal(lib.categoryBelongsToType("defeito", "rma"), false);
    assert.equal(lib.categoryBelongsToType("antigo_frontal", "coleta"), true);
    assert.equal(lib.categoryBelongsToType("nota_fiscal", "coleta"), true);
    assert.equal(lib.categoryBelongsToType("novo_frontal", "coleta"), false);
    assert.equal(lib.categoryBelongsToType("carta_troca", "coleta"), false);
    // reparo/visita: nada de coleta/troca
    assert.equal(lib.categoryBelongsToType("defeito", "reparo"), true);
    assert.equal(lib.categoryBelongsToType("produto_traseira", undefined), true);
    assert.equal(lib.categoryBelongsToType("nota_fiscal", "visita"), false);
});
