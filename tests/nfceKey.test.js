const test = require("node:test");
const assert = require("node:assert/strict");
const { loadTs } = require("./loadTs");

const lib = loadTs("src/lib/nfceKey.ts");

// SE (28), dez/2026, CNPJ 12.345.678/0001-90, NFC-e (65), série 1, nº 1234, emissão normal (1), código 12345678.
const BASE = "28" + "2612" + "12345678000190" + "65" + "001" + "000001234" + "1" + "12345678";
const KEY = BASE + lib.accessKeyCheckDigit(BASE);

test("dígito verificador: chave certa passa, um dígito trocado não", () => {
  assert.equal(KEY.length, 44);
  assert.equal(lib.isValidAccessKey(KEY), true);
  const wrong = KEY.slice(0, 30) + ((Number(KEY[30]) + 1) % 10) + KEY.slice(31);
  assert.equal(lib.isValidAccessKey(wrong), false);
  assert.equal(lib.isValidAccessKey(KEY.slice(0, 43)), false);
  assert.equal(lib.isValidAccessKey(null), false);
});

test("dígito verificador: resto 0 ou 1 vira 0", () => {
  // Procura uma base cujo resto dê 0 ou 1 e confere que o DV é 0.
  for (let n = 0; n < 200; n++) {
    const b = BASE.slice(0, 35) + String(n).padStart(8, "0");
    let sum = 0, w = 2;
    for (let i = b.length - 1; i >= 0; i--) { sum += Number(b[i]) * w; w = w === 9 ? 2 : w + 1; }
    if (sum % 11 < 2) { assert.equal(lib.accessKeyCheckDigit(b), 0); return; }
  }
  assert.fail("nenhuma base com resto 0/1");
});

test("estado, mês e modelo impossíveis são recusados", () => {
  const withDv = b => b + lib.accessKeyCheckDigit(b);
  assert.equal(lib.isValidAccessKey(withDv("99" + BASE.slice(2))), false); // estado 99
  assert.equal(lib.isValidAccessKey(withDv(BASE.slice(0, 4) + "13" + BASE.slice(6))), false); // mês 13
  assert.equal(lib.isValidAccessKey(withDv(BASE.slice(0, 20) + "59" + BASE.slice(22))), false); // modelo 59
});

test("parseAccessKey: estado, mês, CNPJ, modelo e número", () => {
  assert.deepEqual(lib.parseAccessKey(KEY), {
    key: KEY, uf: "SE", month: "2026-12", cnpj: "12345678000190", model: "65", serie: 1, number: 1234,
  });
  assert.equal(lib.describeAccessKey(KEY), "NFC-e nº 1234 · CNPJ 12.345.678/0001-90 · SE · 12/2026");
});

test("findAccessKey: QR Code nas duas versões e chave impressa em grupos", () => {
  assert.equal(lib.findAccessKey(`https://www.sefaz.se.gov.br/nfce/qrcode?p=${KEY}|2|1|1|ABCDEF0123`), KEY);
  assert.equal(lib.findAccessKey(`http://nfce.sefaz.pi.gov.br/nfce/consulta?chNFe=${KEY}&nVersao=100&tpAmb=1`), KEY);
  assert.equal(lib.findAccessKey("Chave de acesso: " + lib.formatAccessKey(KEY)), KEY);
  assert.equal(lib.findAccessKey("Chave: " + KEY.replace(/(\d{4})(?=\d)/g, "$1.")), KEY);
  assert.equal(lib.findAccessKey("cupom 123456 sem chave"), null);
  assert.equal(lib.findAccessKey(""), null);
});

test("nfceFromQr guarda o link só quando é http(s)", () => {
  const url = `https://www.sefaz.se.gov.br/nfce/qrcode?p=${KEY}|2|1|1|ABC`;
  assert.deepEqual(lib.nfceFromQr(url), { key: KEY, url });
  assert.deepEqual(lib.nfceFromQr(KEY), { key: KEY });
  assert.equal(lib.nfceFromQr("qualquer coisa"), null);
});

test("keyMonthDiffers compara o mês da nota com o do lançamento", () => {
  assert.equal(lib.keyMonthDiffers(KEY, "2026-12-15"), false);
  assert.equal(lib.keyMonthDiffers(KEY, "2027-01-02"), true);
});
