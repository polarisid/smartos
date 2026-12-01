const test = require("node:test");
const assert = require("node:assert/strict");
const { loadTs } = require("./loadTs");

const { buildPhotoSections, reportInfoFields, descriptionTitle } = loadTs("src/lib/reportSections.ts");

const photo = (category, order = 0, path) => ({ category, order, url: `https://x/${path || category + order}.jpg`, path: path || `${category}${order}.jpg` });

test("reparo: produto, defeito e pós-reparo, nessa ordem; seção sem foto não aparece", () => {
    const sections = buildPhotoSections({ reportType: "reparo", photos: [photo("pos_reparo"), photo("defeito", 1), photo("defeito", 0), photo("produto_frontal")] });
    assert.deepEqual(sections.map(s => s.key), ["produto", "defeito", "pos_reparo"]);
    assert.deepEqual(sections[1].photos.map(p => p.order), [0, 1]);
    assert.equal(sections[0].photos[0].label, "Frontal");
    assert.equal(sections[0].labeled, true);
    assert.equal(sections[1].labeled, false);
});

test("troca RMA: produto antigo, kit novo, nota fiscal e carta de troca (foto ou PDF), com a legenda de cada posição", () => {
    const sections = buildPhotoSections({
        reportType: "rma",
        photos: [
            photo("carta_troca", 0, "c.pdf"), photo("nota_fiscal", 0, "n.pdf"), photo("nota_fiscal", 1),
            photo("novo_serial"), photo("antigo_serial"), photo("antigo_frontal"), photo("antigo_traseira"),
        ],
    });
    assert.deepEqual(sections.map(s => s.key), ["antigo", "novo", "nota_fiscal", "carta_troca"]);
    assert.deepEqual(sections.map(s => s.title), ["Produto Antigo", "Kit Novo", "Nota Fiscal", "Carta de Troca"]);
    assert.deepEqual(sections[0].photos.map(p => p.label), ["Frontal", "Traseira", "Serial"]);
    assert.equal(sections[2].photos.length, 2);
});

test("coleta: o produto antigo chama 'Produto Coletado'", () => {
    const sections = buildPhotoSections({ reportType: "coleta", photos: [photo("antigo_frontal")] });
    assert.equal(sections[0].title, "Produto Coletado");
});

test("relatório de troca antigo (rma_novo/rma_antigo) continua aparecendo", () => {
    const sections = buildPhotoSections({ reportType: "rma", photos: [photo("rma_antigo"), photo("rma_novo")] });
    assert.deepEqual(sections.map(s => s.title), ["Produto novo", "Produto antigo"]);
});

test("barra de informações: coleta/troca separam produto antigo e kit novo", () => {
    const base = { serviceOrderNumber: "4177", createdAt: new Date(2026, 10, 30), technicianName: "FELIPE", productModel: "RT46", serialNumber: "S1" };
    const reparo = reportInfoFields({ ...base, reportType: "reparo", photos: [] });
    assert.deepEqual(reparo.filter(f => f.value).map(f => f.label), ["OS", "Data", "Técnico", "Produto", "Série"]);

    const rma = reportInfoFields({ ...base, reportType: "rma", newProductModel: "RT47", newSerialNumber: "S2", photos: [] });
    const byLabel = Object.fromEntries(rma.filter(f => f.value).map(f => [f.label, f.value]));
    assert.equal(byLabel["Produto antigo"], "RT46");
    assert.equal(byLabel["Série antigo"], "S1");
    assert.equal(byLabel["Kit novo"], "RT47");
    assert.equal(byLabel["Série kit novo"], "S2");
    assert.equal(byLabel["Tipo"], "Troca RMA");
    assert.equal(byLabel["Data"], "30/11/2026");

    const coleta = reportInfoFields({ ...base, reportType: "coleta", photos: [] });
    assert.equal(coleta.find(f => f.label === "Tipo").value, "Coleta");
    assert.equal(coleta.find(f => f.label === "Kit novo").value, undefined);
});

test("título da descrição por tipo", () => {
    assert.equal(descriptionTitle("rma"), "Descrição da Troca");
    assert.equal(descriptionTitle("coleta"), "Descrição da Coleta");
    assert.equal(descriptionTitle("reparo"), "Descrição do Reparo");
    assert.equal(descriptionTitle(undefined), "Descrição do Reparo");
});
