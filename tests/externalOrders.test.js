const test = require("node:test");
const assert = require("node:assert/strict");
const { loadTs } = require("./loadTs");

const lib = loadTs("src/lib/externalOrders.ts");

test("OS: só dígitos, sem zeros à esquerda", () => {
    assert.equal(lib.normalizeOs(" 4172 345678 "), "4172345678");
    assert.equal(lib.normalizeOs("004172345678"), "4172345678");
    assert.equal(lib.normalizeOs(undefined), "");
});

test("telefones: celular, fixo, com 55/zero, vários no mesmo campo e lixo", () => {
    assert.deepEqual(lib.parsePhones("79 99999-0000"), ["79999990000"]);
    assert.deepEqual(lib.parsePhones("(79) 3333-0000"), ["7933330000"]);
    assert.deepEqual(lib.parsePhones("+55 79 99999-0000"), ["79999990000"]);
    assert.deepEqual(lib.parsePhones("5579999990000"), ["79999990000"]);
    assert.deepEqual(lib.parsePhones("079999990000"), ["79999990000"]);
    assert.deepEqual(lib.parsePhones("79999990000 / 79 98888-1111"), ["79999990000", "79988881111"]);
    assert.deepEqual(lib.parsePhones("79999990000 e 79999990000"), ["79999990000"]);
    assert.deepEqual(lib.parsePhones("12345"), []);
    assert.deepEqual(lib.parsePhones(null), []);
});

test("formatação e links de contato", () => {
    assert.equal(lib.formatPhone("79999990000"), "(79) 99999-0000");
    assert.equal(lib.formatPhone("7933330000"), "(79) 3333-0000");
    assert.equal(lib.telHref("79999990000"), "tel:+5579999990000");
    assert.equal(lib.whatsappHref("79999990000"), "https://wa.me/5579999990000");
    assert.equal(lib.whatsappHref("79999990000", "Olá, tudo bem?"), "https://wa.me/5579999990000?text=Ol%C3%A1%2C%20tudo%20bem%3F");
    assert.equal(lib.isMobile("79999990000"), true);
    assert.equal(lib.isMobile("7933330000"), false);
});

test("conferência: lançada vale mais que rota; sem nenhum dos dois fica solta; mais antigas primeiro", () => {
    const open = [
        { os: "1000000001", agingDays: 3 },
        { os: "1000000002", agingDays: 10 },
        { os: "1000000003", agingDays: 7 },
        { os: "1000000004" },
    ];
    const out = lib.reconcileOrders(open, ["0001000000002", "1000000003"], new Map([["1000000003", "Rota A"], ["1000000001", "Rota B"]]));
    assert.deepEqual(out.counts, { sem_rota: 1, em_rota: 1, lancada: 2 });
    assert.deepEqual(out.rows.map(r => [r.os, r.situation]), [
        ["1000000002", "lancada"], ["1000000003", "lancada"], ["1000000001", "em_rota"], ["1000000004", "sem_rota"],
    ]);
    assert.equal(out.rows.find(r => r.os === "1000000001").routeName, "Rota B");
});

test("planilha: uma linha por OS, telefone formatado, cor pela situação", () => {
    const { rows } = lib.reconcileOrders([{ os: "1", phone: "79999990000", customer: "Fulano", agingDays: 2 }], [], new Map());
    const sheet = lib.reconciliationSheet(rows);
    assert.equal(sheet.rows.length, 1);
    assert.equal(sheet.rows[0].values.length, sheet.headers.length);
    assert.equal(sheet.rows[0].values[7], "(79) 99999-0000");
    assert.equal(sheet.rows[0].tone, "red");
});
