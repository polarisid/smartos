const test = require("node:test");
const assert = require("node:assert/strict");
const { loadTs } = require("./loadTs");

const { parseKm } = loadTs("src/lib/odometer.ts");

test("km com e sem ponto de milhar, com décimo e vazio", () => {
    assert.equal(parseKm("90650"), 90650);
    assert.equal(parseKm("90.650"), 90650);
    assert.equal(parseKm(" 90 650 km "), 90650);
    assert.equal(parseKm("90650,7"), 90650);
    assert.equal(parseKm("1.234.567"), 1234567);
    assert.equal(parseKm(""), undefined);
    assert.equal(parseKm("abc"), undefined);
    assert.equal(parseKm("0"), 0);
});
