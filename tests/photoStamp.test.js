const test = require("node:test");
const assert = require("node:assert/strict");
const { loadTs } = require("./loadTs");

const lib = loadTs("src/lib/photoStamp.ts");
const now = Date.parse("2026-12-10T14:30:00Z");

test("foto de agora vale; antiga e muito no futuro não", () => {
    assert.equal(lib.photoTime(now - 2 * 60000, now).problem, undefined);
    assert.equal(lib.photoTime(now - 14 * 60000, now).problem, undefined);
    assert.equal(lib.photoTime(now - 16 * 60000, now).problem, "antiga");
    assert.equal(lib.photoTime(now - 3 * 86400000, now).problem, "antiga");
    assert.equal(lib.photoTime(now + 3 * 60000, now).problem, undefined);
    assert.equal(lib.photoTime(now + 10 * 60000, now).problem, "futuro");
    assert.equal(lib.photoTime(now - 5 * 60000, now).takenAt.getTime(), now - 5 * 60000);
});

test("sem data no arquivo, vale a hora atual", () => {
    assert.equal(lib.photoTime(0, now).takenAt.getTime(), now);
    assert.equal(lib.photoTime(undefined, now).problem, undefined);
});

test("carimbo com dia, mês, ano e hora com dois dígitos", () => {
    assert.equal(lib.stampTime(new Date(2026, 0, 5, 7, 3, 9)), "05/01/2026 07:03:09");
});
