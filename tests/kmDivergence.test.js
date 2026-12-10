const test = require("node:test");
const assert = require("node:assert/strict");
const { loadTs } = require("./loadTs");
const { kmDivergence } = loadTs("src/lib/kmDivergence.ts");

test("divergência de km: tolerância de 20%, alta acima de 40%, diferença pequena não conta", () => {
    assert.deepEqual(kmDivergence(80, 70), { diff: 10, pct: 14, level: "ok" });
    assert.deepEqual(kmDivergence(107, 80), { diff: 27, pct: 34, level: "alerta" });
    assert.deepEqual(kmDivergence(50, 100), { diff: -50, pct: -50, level: "alto" });
    assert.equal(kmDivergence(18, 10).level, "ok"); // +80%, mas só 8 km
    assert.equal(kmDivergence(80, 0), null);
    assert.equal(kmDivergence(NaN, 50), null);
});
