const test = require("node:test");
const assert = require("node:assert/strict");
const { loadTs } = require("./loadTs");

const { stopBelongsToDay, stopVisitDay, activeStops, reallocationTargets, wasReallocatedInto } = loadTs("src/lib/routeStops.ts");

test("paradas realocadas não contam", () => {
    assert.deepEqual(activeStops([{ id: 1 }, { id: 2, isReallocated: true }]).map(s => s.id), [1]);
    assert.deepEqual(activeStops(undefined), []);
});

test("lista de OS do dia: rota comum segue a data de visita", () => {
    assert.equal(stopBelongsToDay({}, { firstVisitDate: "01/12/2026" }, new Date(2026, 11, 5), "2026-12-01"), true);
    assert.equal(stopBelongsToDay({}, { firstVisitDate: "1/12/26" }, null, "2026-12-01"), true);
    assert.equal(stopBelongsToDay({}, { firstVisitDate: "2026-12-01" }, null, "2026-12-01"), true);
    assert.equal(stopBelongsToDay({}, { firstVisitDate: "02/12/2026" }, new Date(2026, 11, 1), "2026-12-01"), false);
});

test("lista de OS do dia: rota filha vale pelos dias dela, mesmo com data antiga na parada", () => {
    const child = { parentRouteId: "p1", arrivalDate: new Date(2026, 11, 4) };
    const day = new Date(2026, 11, 4);
    // realocada de 02/12 para a rota de 04/12: o dia programado e a visita antigos não valem mais
    const old = { firstVisitDate: "02/12/2026", plannedDay: "2026-12-02" };
    assert.equal(stopBelongsToDay(child, old, day, "2026-12-02"), false);
    assert.equal(stopBelongsToDay(child, old, day, "2026-12-04"), true);
    // rota filha de vários dias: dia programado (ou visita) dentro dela é respeitado
    const long = { parentRouteId: "p1", arrivalDate: new Date(2026, 11, 6) };
    assert.equal(stopBelongsToDay(long, { plannedDay: "2026-12-05" }, day, "2026-12-05"), true);
    assert.equal(stopBelongsToDay(long, { plannedDay: "2026-12-05" }, day, "2026-12-04"), false);
    assert.equal(stopBelongsToDay(long, { firstVisitDate: "06/12/2026" }, day, "2026-12-06"), true);
    // sem data de rota não entra em dia nenhum
    assert.equal(stopBelongsToDay(child, old, null, "2026-12-02"), false);
});

test("OS realocada para rota comum vale pelo dia da rota nova", () => {
    const targets = reallocationTargets([
        { stops: [{ serviceOrder: "1", isReallocated: true, reallocatedToRouteName: "INTERIOR 04/12" }] },
        { stops: [{ serviceOrder: "2", isReallocated: true, reallocatedToRouteName: "CAPITAL (cliente ausente)" }] },
        { stops: [{ serviceOrder: "3" }] },
    ]);
    assert.equal(wasReallocatedInto(targets, "INTERIOR 04/12", "1"), true);
    assert.equal(wasReallocatedInto(targets, "CAPITAL", "2"), true);
    assert.equal(wasReallocatedInto(targets, "INTERIOR", "1"), false);
    assert.equal(wasReallocatedInto(targets, "INTERIOR 04/12", "3"), false);
    const stop = { firstVisitDate: "02/12/2026" };
    assert.equal(stopBelongsToDay({}, stop, new Date(2026, 11, 4), "2026-12-02", true), false);
    assert.equal(stopBelongsToDay({}, stop, new Date(2026, 11, 4), "2026-12-04", true), true);
});

test("stopVisitDay: a data de atendimento é a da OS, não a saída da rota", () => {
    const saida = new Date(2026, 11, 7);
    assert.equal(stopVisitDay({}, { firstVisitDate: "09/12/2026" }, saida), "2026-12-09");
    assert.equal(stopVisitDay({}, { firstVisitDate: "" }, saida), "");
    // rota filha: data antiga fora dos dias da rota não vale, fica o dia da saída
    assert.equal(stopVisitDay({ parentRouteId: "p" }, { firstVisitDate: "01/11/2026" }, saida), "2026-12-07");
    assert.equal(stopVisitDay({ parentRouteId: "p", arrivalDate: new Date(2026, 11, 10) }, { firstVisitDate: "09/12/2026" }, saida), "2026-12-09");
});

test("data de visita alterada: só OS que já estavam na rota, ignorando realocadas e datas inválidas", () => {
    const { changedVisitDays } = loadTs("src/lib/routeStops.ts");
    const before = [
        { serviceOrder: "1", firstVisitDate: "09/12/2026" },
        { serviceOrder: "2", firstVisitDate: "09/12/2026" },
        { serviceOrder: "3", firstVisitDate: "09/12/2026" },
        { serviceOrder: "4", firstVisitDate: "09/12/2026" },
    ];
    const after = [
        { serviceOrder: "1", firstVisitDate: "11/12/2026" },
        { serviceOrder: "2", firstVisitDate: "2026-12-09" },
        { serviceOrder: "3", firstVisitDate: "12/12/2026", isReallocated: true },
        { serviceOrder: "4", firstVisitDate: "" },
        { serviceOrder: "5", firstVisitDate: "11/12/2026" },
    ];
    assert.deepEqual([...changedVisitDays(before, after)], [["1", "2026-12-11"]]);
});

test("OS que volta para a rota de origem deixa de aparecer como realocada", () => {
    const { putStopBack } = loadTs("src/lib/routeStops.ts");
    const stops = [{ serviceOrder: "1" }, { serviceOrder: "2", isReallocated: true, reallocatedToRouteName: "B" }, { serviceOrder: "3" }];
    const out = putStopBack(stops, { serviceOrder: "2", consumerName: "X", isReallocated: false });
    assert.deepEqual(out.map(s => s.serviceOrder), ["1", "2", "3"]);
    assert.equal(out[1].isReallocated, false);
    assert.equal(out[1].reallocatedToRouteName, undefined);
    assert.equal(out[1].consumerName, "X");
    assert.equal(activeStops(out).length, 3);
    // OS nova entra no fim; a lista original não muda.
    assert.deepEqual(putStopBack(stops, { serviceOrder: "4" }).map(s => s.serviceOrder), ["1", "2", "3", "4"]);
    assert.equal(stops[1].isReallocated, true);
    // Marca repetida da mesma OS (idas e voltas) some junto.
    const twice = putStopBack([{ serviceOrder: "2", isReallocated: true }, { serviceOrder: "2", isReallocated: true }], { serviceOrder: "2" });
    assert.equal(twice.length, 1);
});

test("marca de realocada antiga some quando a OS já está ativa na rota", () => {
    const { dropStaleReallocated } = loadTs("src/lib/routeStops.ts");
    const out = dropStaleReallocated([{ serviceOrder: "1", isReallocated: true }, { serviceOrder: "2", isReallocated: true }, { serviceOrder: "1" }]);
    assert.deepEqual(out, [{ serviceOrder: "2", isReallocated: true }, { serviceOrder: "1" }]);
});

test("busca de OS: separa rotas abertas das antigas, sem repetir", () => {
    const { matchStopsByOrder } = loadTs("src/lib/routeStops.ts");
    const stop = os => ({ serviceOrder: os });
    const ativa = { id: "a", isActive: true, createdAt: new Date("2026-12-01"), stops: [stop("4177198197"), stop("999")] };
    const velha = { id: "v", isActive: false, createdAt: new Date("2026-05-01"), stops: [stop("4177198197")] };
    const media = { id: "m", isActive: false, createdAt: new Date("2026-09-01"), stops: [stop("4177198197")] };
    const found = matchStopsByOrder([ativa], [velha, { ...ativa }, media], " 4177198197 ");
    assert.deepEqual(found.open.map(m => m.route.id), ["a"]);
    assert.deepEqual(found.old.map(m => m.route.id), ["m", "v"]);
    assert.deepEqual(matchStopsByOrder([ativa], [velha], ""), { open: [], old: [] });
});
