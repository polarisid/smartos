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
    assert.equal(sheet.rows[0].values[8], "(79) 99999-0000");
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

test("peças do GSPN: sem repetir, com quantidade e texto para tela/planilha", () => {
    const parts = lib.gspnParts({ parts_no01: "BN94-1", quantity01: "2", parts_description_01: "Placa", parts_no02: "BN94-1", parts_no03: "BN96-2", quantity03: "1", parts_no04: "" });
    assert.deepEqual(parts, [{ code: "BN94-1", description: "Placa", quantity: 2 }, { code: "BN96-2", description: "", quantity: 1 }]);
    assert.equal(lib.partsText(parts), "BN94-1 (x2), BN96-2");
    assert.equal(lib.partsText(undefined), "");
});

test("filtros: tipo, status, sub-status (inclusive vazio) e peças", () => {
    const o = (over) => ({ serviceType: "IH", status: "Pending", reason: "Parts In Transit (Samsung)", parts: [{ code: "BN94-1", description: "Placa principal" }], ...over });
    assert.equal(lib.matchesOrderFilters({}, o()), true);
    assert.equal(lib.matchesOrderFilters({ serviceType: "IH" }, o()), true);
    assert.equal(lib.matchesOrderFilters({ serviceType: "RH" }, o()), false);
    assert.equal(lib.matchesOrderFilters({ status: "Pending", reason: "Parts In Transit (Samsung)" }, o()), true);
    assert.equal(lib.matchesOrderFilters({ reason: "FTF(Ready to go)" }, o()), false);
    // sub-status vazio
    assert.equal(lib.matchesOrderFilters({ reason: lib.NO_VALUE }, o({ reason: "" })), true);
    assert.equal(lib.matchesOrderFilters({ reason: lib.NO_VALUE }, o({ reason: undefined })), true);
    assert.equal(lib.matchesOrderFilters({ reason: lib.NO_VALUE }, o()), false);
    // peças
    assert.equal(lib.matchesOrderFilters({ parts: "with" }, o()), true);
    assert.equal(lib.matchesOrderFilters({ parts: "with" }, o({ parts: [] })), false);
    assert.equal(lib.matchesOrderFilters({ parts: "without" }, o({ parts: undefined })), true);
    assert.equal(lib.matchesOrderFilters({ parts: "without" }, o()), false);
    assert.equal(lib.matchesOrderFilters({ partText: "bn94" }, o()), true);
    assert.equal(lib.matchesOrderFilters({ partText: " PLACA " }, o()), true);
    assert.equal(lib.matchesOrderFilters({ partText: "xyz" }, o()), false);
    assert.equal(lib.matchesOrderFilters({ partText: "bn94" }, o({ parts: [] })), false);
});

test("filtros: contagem por valor e quantos filtros estão ligados", () => {
    assert.deepEqual(lib.facetCounts(["IH", "RH", "IH", undefined, "", "IH"]), [{ value: "IH", count: 3 }, { value: lib.NO_VALUE, count: 2 }, { value: "RH", count: 1 }]);
    assert.equal(lib.activeFilterCount({}), 0);
    assert.equal(lib.activeFilterCount({ serviceType: "IH", parts: "with", partText: "  " }), 2);
});

test("conferência de datas leva tipo, sub-status e peças da OS para os filtros", () => {
    const open = [{ os: "1", appointmentDate: "2/12/26", serviceType: "IH", reason: "FTF(Ready to go)", status: "Pending", parts: [{ code: "BN94-1" }] }];
    const { rows } = lib.checkStopDates([{ os: "1", routeName: "R", stopDate: "2/12/26" }], open);
    assert.equal(rows[0].serviceType, "IH");
    assert.equal(rows[0].reason, "FTF(Ready to go)");
    assert.equal(rows[0].parts[0].code, "BN94-1");
    const sheet = lib.dateCheckSheet(rows);
    assert.equal(sheet.rows[0].values.length, sheet.headers.length);
    assert.equal(sheet.rows[0].values[11], "BN94-1");
});

test("atraso: data da visita no GSPN já passou e a OS segue aberta", () => {
    const now = new Date(2026, 11, 2, 10, 0); // 02/12/2026
    assert.equal(lib.localTodayIso(now), "2026-12-02");
    assert.equal(lib.lateDaysOf("2026-11-30", "2026-12-02"), 2);
    assert.equal(lib.lateDaysOf("2026-12-02", "2026-12-02"), 0);
    assert.equal(lib.lateDaysOf("2026-12-09", "2026-12-02"), 0);
    assert.equal(lib.lateDaysOf(null, "2026-12-02"), null);
    assert.equal(lib.gspnVisitIso({ appointmentDate: "00/00/0000", firstVisitDate: "5/11/26" }), "2026-11-05");

    const open = [
        { os: "1", appointmentDate: "28/11/2026", agingDays: 5 },
        { os: "2", appointmentDate: "9/12/26" },
        { os: "3" },
    ];
    const rec = lib.reconcileOrders(open, [], new Map(), now);
    const byOs = Object.fromEntries(rec.rows.map(r => [r.os, r.lateDays]));
    assert.deepEqual(byOs, { 1: 4, 2: 0, 3: null });

    // datas das rotas: usa a data do GSPN; sem ela, a da rota; OS fora do GSPN não é "atrasada"
    const { rows } = lib.checkStopDates([
        { os: "1", routeName: "R", stopDate: "05/12/2026" },
        { os: "2", routeName: "R", stopDate: "01/12/2026" },
        { os: "3", routeName: "R", stopDate: "30/11/2026" },
        { os: "9", routeName: "R", stopDate: "01/11/2026" },
    ], open, now);
    const late = Object.fromEntries(rows.map(r => [r.os, r.lateDays]));
    assert.deepEqual(late, { 1: 4, 2: 0, 3: 2, 9: null });
});

test("ordenar por coluna: números, textos, vazios no fim e ciclo do clique", () => {
    const rows = [{ id: "a", n: 5, t: "Beta" }, { id: "b", n: null, t: "alfa" }, { id: "c", n: 2, t: "" }, { id: "d", n: 9, t: "Casa 10" }, { id: "e", n: 7, t: "Casa 2" }];
    assert.deepEqual(lib.sortBy(rows, r => r.n, "asc").map(r => r.id), ["c", "a", "e", "d", "b"]);
    assert.deepEqual(lib.sortBy(rows, r => r.n, "desc").map(r => r.id), ["d", "e", "a", "c", "b"]);
    assert.deepEqual(lib.sortBy(rows, r => r.t, "asc").map(r => r.id), ["b", "a", "e", "d", "c"]); // alfa, Beta, Casa 2, Casa 10, vazio
    assert.equal(lib.nextSort(null, "x").dir, "asc");
    assert.equal(lib.nextSort({ key: "x", dir: "asc" }, "x").dir, "desc");
    assert.equal(lib.nextSort({ key: "x", dir: "desc" }, "x"), null);
    assert.deepEqual(lib.nextSort({ key: "x", dir: "desc" }, "y"), { key: "y", dir: "asc" });
});

test("celular digitado à mão: só um celular válido, somado aos da base", () => {
    assert.equal(lib.parseMobile("(79) 99999-0000"), "79999990000");
    assert.equal(lib.parseMobile("+55 79 99999-0000"), "79999990000");
    for (const bad of ["", null, "99999-0000", "(79) 3333-0000", "79 99999-0000 / 79 98888-1111", "abc"]) assert.equal(lib.parseMobile(bad), null);
    assert.deepEqual(lib.withManualPhone(undefined, "79999990000"), { raw: null, phones: ["79999990000"], manual: "79999990000" });
    const fixo = { phones: ["7933330000"], raw: "79 3333-0000", status: "Aberta" };
    assert.deepEqual(lib.withManualPhone(fixo, "79999990000").phones, ["7933330000", "79999990000"]);
    assert.deepEqual(lib.withManualPhone({ phones: ["79999990000"], raw: "x" }, "79999990000").phones, ["79999990000"]);
    assert.deepEqual(fixo.phones, ["7933330000"]);
});

test("roteirizar da nuvem: a parada leva o tipo de serviço do GSPN", () => {
    assert.equal(lib.gspnRowToStop({ service_order_no: "1", service_type: "RH" }).ts, "RH");
    assert.equal(lib.gspnRowToStop({ service_order_no: "1" }).ts, "");
});
