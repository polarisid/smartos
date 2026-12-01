const test = require("node:test");
const assert = require("node:assert/strict");
const { loadTs } = require("./loadTs");

const { stopBelongsToDay, activeStops } = loadTs("src/lib/routeStops.ts");

test("paradas realocadas não contam", () => {
    assert.deepEqual(activeStops([{ id: 1 }, { id: 2, isReallocated: true }]).map(s => s.id), [1]);
    assert.deepEqual(activeStops(undefined), []);
});

test("lista de OS do dia: rota filha vale pelo dia dela, as demais pela data de visita", () => {
    const visit1201 = f => f === "01/12/2026";
    const child = { parentRouteId: "p1" };
    const normal = {};
    const stopFvd1201 = { firstVisitDate: "01/12/2026" };
    // rota filha do dia 05/12 com OS de visita 01/12: NÃO aparece no dia 01/12, aparece no dia 05/12
    assert.equal(stopBelongsToDay(child, stopFvd1201, new Date(2026, 11, 5), "2026-12-01", visit1201), false);
    assert.equal(stopBelongsToDay(child, stopFvd1201, new Date(2026, 11, 5), "2026-12-05", visit1201), true);
    // dia programado na própria parada manda mais que a data da rota
    assert.equal(stopBelongsToDay(child, { ...stopFvd1201, plannedDay: "2026-12-02" }, new Date(2026, 11, 5), "2026-12-02", visit1201), true);
    // rota comum: segue a data de visita (rotas de vários dias)
    assert.equal(stopBelongsToDay(normal, stopFvd1201, new Date(2026, 11, 5), "2026-12-01", visit1201), true);
    assert.equal(stopBelongsToDay(normal, { firstVisitDate: "02/12/2026" }, new Date(2026, 11, 1), "2026-12-01", visit1201), false);
    // rota filha sem data nenhuma não entra em dia nenhum
    assert.equal(stopBelongsToDay(child, stopFvd1201, null, "2026-12-01", visit1201), false);
});
