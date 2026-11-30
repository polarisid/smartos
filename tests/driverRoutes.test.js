const test = require("node:test");
const assert = require("node:assert/strict");
const { loadTs } = require("./loadTs");

const lib = loadTs("src/lib/driverRoutes.ts");

const route = (id, over = {}) => ({ id, createdAt: new Date("2026-11-01T10:00:00Z"), ...over });

test("nome: ignora acento, caixa e pontuação", () => {
    assert.equal(lib.normalizeName("  JOSÉ  Gomes. "), "jose gomes");
    assert.equal(lib.normalizeName(undefined), "");
});

test("rota é do motorista quando os nomes batem (igual ou nome mais curto contido no maior)", () => {
    assert.equal(lib.isMyRoute({ driverName: "JOSE GOMES" }, "José Gomes"), true);
    assert.equal(lib.isMyRoute({ driverName: "José Gomes da Silva" }, "JOSE GOMES"), true);
    assert.equal(lib.isMyRoute({ driverName: "JOSE GOMES" }, "José Gomes da Silva"), true);
    assert.equal(lib.isMyRoute({ driverName: "José Carlos" }, "José Gomes"), false);
    assert.equal(lib.isMyRoute({ driverName: "José" }, "José Gomes"), false); // uma palavra só não basta
    assert.equal(lib.isMyRoute({ driverName: "José" }, "José"), true);
    assert.equal(lib.isMyRoute({}, "José Gomes"), false);
    assert.equal(lib.isMyRoute({ driverName: "José Gomes" }, ""), false);
});

test("lista: sem rascunho/cancelada, mais recentes primeiro, separando as do motorista", () => {
    const routes = [
        route("velha", { plannedDate: new Date("2026-10-01"), driverName: "Jose Gomes" }),
        route("rascunho", { isDraft: true, driverName: "Jose Gomes" }),
        route("cancelada", { isCanceled: true }),
        route("nova", { plannedDate: new Date("2026-11-20"), driverName: "Outro Motorista" }),
        route("minha-nova", { departureDate: new Date("2026-11-15"), driverName: "JOSÉ GOMES" }),
    ];
    const { mine, others } = lib.splitMyRoutes(routes, "José Gomes");
    assert.deepEqual(mine.map(r => r.id), ["minha-nova", "velha"]);
    assert.deepEqual(others.map(r => r.id), ["nova"]);
});

test("com vínculo, só valem as rotas dos motoristas ligados ao login (o nome é ignorado)", () => {
    const routes = [
        route("a", { driverId: "d1", driverName: "Outro Nome", plannedDate: new Date("2026-11-02") }),
        route("b", { driverId: "d2", driverName: "Jose Gomes", plannedDate: new Date("2026-11-03") }),
        route("c", { plannedDate: new Date("2026-11-04"), driverName: "Jose Gomes" }),
    ];
    const linked = lib.splitMyRoutes(routes, "José Gomes", ["d1"]);
    assert.equal(linked.byLink, true);
    assert.deepEqual(linked.mine.map(r => r.id), ["a"]);
    assert.deepEqual(linked.others.map(r => r.id), ["c", "b"]);
    const byName = lib.splitMyRoutes(routes, "José Gomes", []);
    assert.equal(byName.byLink, false);
    assert.deepEqual(byName.mine.map(r => r.id), ["c", "b"]);
});
