const test = require("node:test");
const assert = require("node:assert/strict");
const { loadTs } = require("./loadTs");

const { classifyReply, parseIncoming, pickConfirmation, nextStatus, confirmStopInList } = loadTs("src/lib/visitReply.ts");

test("resposta: botão Confirmar e SIM confirmam; dúvida ou recusa não", () => {
    for (const t of ["Confirmar", "SIM", "sim!", "Sim, confirmo", "ok", "Confirmado 👍", "pode vir", "Sim confirmado"]) {
        assert.equal(classifyReply(t), "confirmed", t);
    }
    for (const t of ["Não", "nao vou estar", "Sim, mas preciso remarcar", "Quero reagendar", "Qual o horário?", "sim mas so a tarde", "N", "Pode ser outro dia?"]) {
        assert.equal(classifyReply(t), "replied", t);
    }
    assert.equal(classifyReply("   "), null);
});

const base = {
    event: "message_created",
    message_type: "incoming",
    content: "Confirmar",
    inbox: { id: 25 },
    sender: { phone_number: "+5579988036337" },
    conversation: { id: 812 },
};

test("aviso do Chatwoot: só mensagem recebida do contato", () => {
    assert.deepEqual(parseIncoming(base), { inboxId: 25, phone: "+5579988036337", text: "Confirmar", conversationId: 812 });
    assert.equal(parseIncoming({ ...base, message_type: "outgoing" }), null);
    assert.equal(parseIncoming({ ...base, private: true }), null);
    assert.equal(parseIncoming({ ...base, event: "conversation_updated" }), null);
    assert.equal(parseIncoming({ ...base, content: "" }), null);
    assert.equal(parseIncoming(null), null);
    // Botão sem content: texto vem nos atributos; telefone pela conversa.
    const btn = { ...base, content: null, content_attributes: { button_text: "Confirmar" }, sender: {}, conversation: { id: 9, meta: { sender: { phone_number: "+557988036337" } } } };
    assert.equal(parseIncoming(btn).text, "Confirmar");
    assert.equal(parseIncoming(btn).phone, "+557988036337");
});

test("acha o envio pelo celular (com ou sem nono dígito) e confirmada não volta atrás", () => {
    const rows = [
        { id: "b", phone: "11951796700", status: "sent", test: true, service_order: "1", unidade_id: "u", sent_at: "2026-12-10" },
        { id: "a", phone: "79988036337", status: "sent", test: false, service_order: "4177183140", unidade_id: "u", sent_at: "2026-12-09" },
    ];
    assert.equal(pickConfirmation(rows, "+557988036337").id, "a");
    assert.equal(pickConfirmation(rows, "5511951796700").id, "b");
    assert.equal(pickConfirmation(rows, "5521999990000"), null);
    assert.equal(nextStatus("confirmed", "replied"), "confirmed");
    assert.equal(nextStatus("replied", "confirmed"), "confirmed");
    assert.equal(nextStatus("sent", "replied"), "replied");
});

test("marca só a parada da OS como confirmada", () => {
    const stops = [{ serviceOrder: "1", messageStatus: "sent" }, { serviceOrder: "2" }];
    const next = confirmStopInList(stops, "1");
    assert.equal(next[0].messageStatus, "confirmed");
    assert.equal(next[0].confirmedByMessage, true);
    assert.equal(next[1], stops[1]);
    assert.equal(confirmStopInList(next, "1"), null);
    assert.equal(confirmStopInList(stops, "9"), null);
});
