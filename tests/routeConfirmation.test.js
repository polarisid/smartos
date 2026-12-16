const test = require("node:test");
const assert = require("node:assert/strict");
const { loadTs } = require("./loadTs");

const { DEFAULT_CONFIRMATION_TEMPLATE, buildConfirmationMessage, chatwootTemplateValues, parseInboxId, pendingMarkers, messageStatusOf, markMessageSent, cycleMessageStatus } =
    loadTs("src/lib/routeConfirmation.ts");

const stop = { serviceOrder: "4171234567", consumerName: "Maria da Silva", city: "Aracaju", firstVisitDate: "05/12/2026", turn: "M" };

test("preenche a mensagem com os dados da parada", () => {
    const { message, missing } = buildConfirmationMessage(DEFAULT_CONFIRMATION_TEMPLATE, stop);
    assert.deepEqual(missing, []);
    assert.match(message, /referente à OS 4171234567 está confirmada para 05\/12\/2026, no período da manhã\./);
    assert.match(message, /responda SIM/);
    assert.deepEqual(pendingMarkers(message), []);
});

test("período sai com a frase certa para cada turno", () => {
    const period = turn => buildConfirmationMessage("{{periodo}}", { ...stop, turn }).message;
    assert.equal(period("T"), "no período da tarde");
    assert.equal(period("C"), "em horário comercial");
    assert.equal(period("14h às 16h"), "no período: 14h às 16h");
    assert.equal(period(""), "[período]");
});

test("dado que falta vira marcador visível", () => {
    const { message, missing } = buildConfirmationMessage(DEFAULT_CONFIRMATION_TEMPLATE, { ...stop, firstVisitDate: "00/00/0000", turn: "", city: undefined });
    assert.deepEqual(missing, ["data da visita", "período"]);
    assert.match(message, /para \[data da visita\], \[período\]\./);
    assert.doesNotMatch(message, /undefined|\{\{/);
    assert.deepEqual(pendingMarkers(message), ["data da visita", "período"]);
    assert.equal(buildConfirmationMessage("em {{city}}", { ...stop, city: undefined }).message, "em [cidade]");
});

test("valores para o modelo do Chatwoot", () => {
    const values = s => chatwootTemplateValues(s).map(v => v.value);
    assert.deepEqual(values(stop), ["4171234567", "05/12/2026", "manhã"]);
    assert.deepEqual(values({ ...stop, turn: "C" }), ["4171234567", "05/12/2026", "manhã ou tarde (horário comercial)"]);
    assert.deepEqual(values({ ...stop, turn: "", firstVisitDate: "00/00/0000" }), ["4171234567", "", ""]);
});

test("caixa do Chatwoot: aceita o número ou o endereço copiado", () => {
    assert.equal(parseInboxId("29"), 29);
    assert.equal(parseInboxId(29), 29);
    assert.equal(parseInboxId("chat.exemplo.com/app/accounts/5/inbox/29"), 29);
    assert.equal(parseInboxId("https://chat.exemplo.com/app/accounts/5/settings/inboxes/31"), 31);
    for (const bad of ["", null, undefined, "0", "abc", "chat.exemplo.com/app/accounts/5/contacts"]) assert.equal(parseInboxId(bad), null);
});

test("variável fora do modelo não é cobrada", () => {
    assert.deepEqual(buildConfirmationMessage("OS {{serviceOrder}}", { serviceOrder: "1" }), { message: "OS 1", missing: [] });
});

test("status: dados antigos, ciclo e envio", () => {
    assert.equal(messageStatusOf({ confirmedByMessage: true }), "confirmed");
    const sent = markMessageSent(stop);
    assert.equal(sent.messageStatus, "sent");
    assert.equal(sent.confirmedByMessage, false);
    const confirmed = cycleMessageStatus(sent);
    assert.equal(confirmed.messageStatus, "confirmed");
    assert.equal(confirmed.confirmedByMessage, true);
    assert.equal(markMessageSent(confirmed), confirmed);
    const cleared = cycleMessageStatus(confirmed);
    assert.equal(messageStatusOf(cleared), "none");
    assert.equal(cycleMessageStatus(cleared).messageStatus, "sent");
});

test("coleta/troca: modelo sugerido, variáveis e registro do envio", () => {
    const lib = loadTs("src/lib/routeConfirmation.ts");
    assert.equal(lib.visitKindOf({ stopType: "coleta" }), "coleta");
    for (const t of ["padrao", "entrega", undefined]) assert.equal(lib.visitKindOf({ stopType: t }), "visita");
    assert.deepEqual(lib.templateVariables("coleta", ["123", "20/12/2026", "tarde"]), ["20/12/2026", "tarde"]);
    assert.deepEqual(lib.templateVariables("visita", ["123", "20/12/2026", "tarde"]), ["123", "20/12/2026", "tarde"]);
    const stop = { serviceOrder: "123", firstVisitDate: "20/12/2026", turn: "T" };
    assert.deepEqual(lib.templateRows(stop, "coleta").map(r => [r.variable, r.label]), [[1, "Data"], [2, "Período"]]);
    assert.ok(lib.sameTemplateName("coleta_troca_simultanea_", "_coleta_troca_simultanea_"));
    assert.ok(!lib.sameTemplateName("coleta_apos_ressarcimento", "_coleta_troca_simultanea_"));
    assert.deepEqual(lib.unpackPeriod(lib.packPeriod("coleta", "manhã")), { kind: "coleta", period: "manhã" });
    assert.deepEqual(lib.unpackPeriod(lib.packPeriod("visita", "manhã")), { kind: "visita", period: "manhã" });
    assert.deepEqual(lib.unpackPeriod(null), { kind: "visita", period: null });
    assert.match(lib.chatwootTemplateContent(["123", "20/12/2026", "tarde"], "coleta"), /coleta\/troca está agendada para o dia 20\/12\/2026, no período da tarde/);
});

test("coleta/troca é automática no serviço RH; o tipo vem da parada ou do GSPN", () => {
    const lib = loadTs("src/lib/routeConfirmation.ts");
    assert.equal(lib.visitKindOf({ stopType: "padrao", ts: " rh " }), "coleta");
    assert.equal(lib.visitKindOf({ stopType: "padrao", ts: "IH" }), "visita");
    assert.equal(lib.visitKindOf({ stopType: "coleta", ts: "IH" }), "coleta");
    assert.equal(lib.serviceTypeOf({ serviceOrder: "4176", ts: "ih" }, { "4176": "RH" }), "IH");
    assert.equal(lib.serviceTypeOf({ serviceOrder: "004176", ts: "" }, { "4176": "RH" }), "RH");
    assert.equal(lib.serviceTypeOf({ serviceOrder: "4176", ts: "" }), "");
});
