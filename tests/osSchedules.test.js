const test = require("node:test");
const assert = require("node:assert/strict");
const { loadTs } = require("./loadTs");

const { schedulesForDay, schedulesForRoute, isScheduled } = loadTs("src/lib/osSchedules.ts");

const s = (osNumber, day, turn, city) => ({ id: osNumber + day, osNumber, day, turn, city, createdAt: new Date() });

test("schedulesForDay: só o dia pedido, por turno e cidade", () => {
    const list = [s("1", "2026-12-18", "T", "Recife"), s("2", "2026-12-18", "M", "Olinda"), s("3", "2026-12-19", "M", "Recife"), s("4", "2026-12-18", undefined, "Abreu"), s("5", "2026-12-18", "M", "Arcoverde")];
    assert.deepEqual(schedulesForDay(list, "2026-12-18").map(x => x.osNumber), ["5", "2", "1", "4"]);
});

test("schedulesForRoute: marca as OS que já estão nas paradas (realocadas não contam)", () => {
    const list = [s("4176816596", "2026-12-18", "M"), s("4176816436", "2026-12-18", "T"), s("999", "2026-12-18", "T")];
    const stops = [{ serviceOrder: " 4176816596 " }, { serviceOrder: "4176816436", isReallocated: true }];
    assert.deepEqual(schedulesForRoute(list, "2026-12-18", stops).map(m => [m.schedule.osNumber, m.inRoute]), [["4176816596", true], ["4176816436", false], ["999", false]]);
});

test("isScheduled: mesma OS no mesmo dia, ignorando espaços", () => {
    const list = [s("4176816596", "2026-12-18")];
    assert.equal(isScheduled(list, "4176816596 ", "2026-12-18"), true);
    assert.equal(isScheduled(list, "4176816596", "2026-12-19"), false);
});
