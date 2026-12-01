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

test("cópia local: OS aberta vale 2 dias; OS fechada lá vale sempre", () => {
    const now = Date.parse("2026-12-10T12:00:00Z");
    const h = n => n * 3600 * 1000;
    assert.equal(lib.isContactFresh({ syncedAt: now - h(47) }, now), true);
    assert.equal(lib.isContactFresh({ syncedAt: now - h(49) }, now), false);
    assert.equal(lib.isContactFresh({ closed: true, syncedAt: now - h(24 * 60) }, now), true);
});

test("cópia local: fecha só as OS que estavam abertas e sumiram do outro sistema", () => {
    assert.deepEqual(lib.osToClose(["1", "2", "3"], ["2", "4"]), ["1", "3"]);
    assert.deepEqual(lib.osToClose([], ["1"]), []);
    assert.deepEqual(lib.osToClose(["1"], []), ["1"]);
});

test("data do GSPN: dd/mm/aaaa, d/m/aa, sem data e inválidas", () => {
    assert.equal(lib.parseGspnDate("30/11/2026"), "2026-11-30");
    assert.equal(lib.parseGspnDate("2/12/26"), "2026-12-02");
    assert.equal(lib.parseGspnDate("10/3/26"), "2026-03-10");
    assert.equal(lib.parseGspnDate("00/00/0000"), null);
    assert.equal(lib.parseGspnDate("31/02/2026"), null);
    assert.equal(lib.parseGspnDate("13/13/2026"), null);
    assert.equal(lib.parseGspnDate(""), null);
    assert.equal(lib.parseGspnDate(undefined), null);
    assert.equal(lib.isoToBr("2026-12-02"), "02/12/2026");
});

test("datas: compara a parada com o agendamento do GSPN (ou a 1ª visita) e ordena o que não bate primeiro", () => {
    const open = [
        { os: "1", appointmentDate: "2/12/26", firstVisitDate: "10/11/2026", status: "Pending" },
        { os: "2", appointmentDate: "00/00/0000", firstVisitDate: "5/12/26" },
        { os: "3", appointmentDate: "00/00/0000", firstVisitDate: "00/00/0000" },
        { os: "4", appointmentDate: "7/12/26" },
    ];
    const stops = [
        { os: "1", routeName: "R", stopDate: "02/12/2026" },      // bate
        { os: "2", routeName: "R", stopDate: "3/12/26" },          // sem agendamento: usa a 1ª visita (5/12) -> 2 dias antes
        { os: "3", routeName: "R", stopDate: "3/12/26" },          // GSPN sem nenhuma data
        { os: "4", routeName: "R", stopDate: "" },                 // sem data na rota
        { os: "9", routeName: "R", stopDate: "3/12/26" },          // não está aberta lá
        { os: "4", routeName: "R2", stopDate: "9/12/26" },         // diferente por 2 dias
    ];
    const { rows, counts } = lib.checkStopDates(stops, open);
    assert.deepEqual(counts, { ok: 1, diferente: 2, sem_agendamento: 1, sem_data_rota: 1, fora_do_gspn: 1 });
    assert.deepEqual(rows.map(r => `${r.os}:${r.status}`), ["2:diferente", "4:diferente", "4:sem_data_rota", "3:sem_agendamento", "9:fora_do_gspn", "1:ok"]);
    const two = rows.find(r => r.os === "2");
    assert.equal(two.diffDays, -2);
    assert.equal(two.gspnField, "primeira_visita");
    assert.equal(rows.find(r => r.os === "1").gspnField, "agendamento");
    const sheet = lib.dateCheckSheet(rows);
    assert.ok(sheet.rows.every(r => r.values.length === sheet.headers.length));
});

test("roteirizar da nuvem: linha do GSPN vira parada com peças e data da visita", () => {
    const stop = lib.gspnRowToStop({
        service_order_no: " 4170000001 ", asc_job_no: "J1", nome_cliente: "Fulano", cidade: "Aracaju", bairro: "Centro", estado: "SE", cep: "49000000",
        model: "UN50", pending_aging_days: "4", request_date: "21/10/2026", asc_last_appointment_date: "00/00/0000", col_1st_visit_date: "2/12/26",
        in_out_warranty_flag: "LP", service_product_description: "TV", status_comment: "aguardando",
        parts_no01: "BN94-1", quantity01: "2", parts_description_01: "Placa", parts_no02: "BN94-1", parts_no03: "BN96-2", quantity03: "x",
    });
    assert.equal(stop.serviceOrder, "4170000001");
    assert.equal(stop.firstVisitDate, "02/12/2026");
    assert.equal(stop.warrantyType, "LP");
    assert.equal(stop.stopType, "padrao");
    assert.deepEqual(stop.parts.map(p => [p.code, p.quantity, p.description]), [["BN94-1", 2, "Placa"], ["BN96-2", 1, ""]]);
});

test("tipos de serviço excluídos (CI) saem do filtro e OS sem tipo continua valendo", () => {
    assert.deepEqual(lib.EXCLUDED_SERVICE_TYPES, ["CI"]);
    assert.equal(lib.serviceTypeFilter(), "service_type.is.null,service_type.not.in.(CI)");
});
