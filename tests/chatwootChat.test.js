const test = require("node:test");
const assert = require("node:assert/strict");
const { loadTs } = require("./loadTs");

const { toChatMessages, findVisitConversation, conversationMessages } = loadTs("src/lib/chatwoot.ts");

const config = { url: "https://cw.example", accountId: "1", token: "t", inboxId: 25, templateName: "x", language: "pt_BR", testPhone: null, testPhones: [] };
const reply = (body) => ({ ok: true, status: 200, json: async () => body });

test("mini chat: ignora notas internas e avisos; ordena e identifica quem falou", () => {
    const out = toChatMessages({ payload: [
        { id: 3, message_type: 0, content: "Confirmar", created_at: 200 },
        { id: 1, message_type: 1, content: "Olá! Sua visita...", created_at: 100, sender: { available_name: "Ana" } },
        { id: 2, message_type: 1, content: "nota", private: true, created_at: 150 },
        { id: 4, message_type: 2, content: "Conversa resolvida", created_at: 300 },
        { id: 5, message_type: 0, content: null, attachments: [{ file_type: "audio" }], created_at: 400 },
    ] });
    assert.deepEqual(out.map(m => [m.id, m.from, m.author, m.text]), [
        [1, "empresa", "Ana", "Olá! Sua visita..."],
        [3, "cliente", null, "Confirmar"],
        [5, "cliente", null, "[áudio]"],
    ]);
    assert.equal(out[0].at, new Date(100000).toISOString());
});

test("mini chat: acha a conversa do número só na caixa da unidade", async () => {
    const calls = [];
    const fetchImpl = async (url) => {
        calls.push(url);
        if (url.includes("/contacts/search")) return reply({ payload: [{ id: 7, phone_number: "+5579999944551" }, { id: 8, phone_number: "+5511900000000" }] });
        if (url.endsWith("/contacts/7/conversations")) return reply({ payload: [
            { id: 10, inbox_id: 25, last_activity_at: 100 },
            { id: 11, inbox_id: 25, last_activity_at: 300 },
            { id: 12, inbox_id: 29, last_activity_at: 900 },
        ] });
        throw new Error("inesperado " + url);
    };
    assert.equal(await findVisitConversation(config, "79999944551", null, fetchImpl), 11);
    assert.equal(await findVisitConversation(config, "79999944551", 10, fetchImpl), 10);
    // Número gravado de outra caixa não vale: cai na mais recente da caixa certa.
    assert.equal(await findVisitConversation(config, "79999944551", 12, fetchImpl), 11);
    assert.ok(!calls.some(u => u.includes("/contacts/8/")));
});

test("mini chat: sem contato não há conversa; mensagens vêm da conversa", async () => {
    assert.equal(await findVisitConversation(config, "79999944551", null, async () => reply({ payload: [] })), null);
    const msgs = await conversationMessages(config, 11, async (url) => {
        assert.equal(url, "https://cw.example/api/v1/accounts/1/conversations/11/messages");
        return reply({ payload: [{ id: 1, message_type: 0, content: "oi", created_at: 1 }] });
    });
    assert.equal(msgs[0].text, "oi");
});

test("mini chat: tira a assinatura **Nome**: do começo da mensagem do atendente", () => {
    const [m] = toChatMessages([{ id: 1, message_type: 1, content: "**Sistema**:\n\nPrezado cliente", created_at: 1 }]);
    assert.equal(m.text, "Prezado cliente");
    assert.equal(m.author, "Sistema");
});

test("mini chat: marca o modelo de confirmação, a entrega e as opções do robô", () => {
    const out = toChatMessages([
        { id: 1, message_type: 1, content: "Olá! Somos da...", status: "read", created_at: 1, content_attributes: { campaign_name: "Confirmação de visita OS 4177166051" } },
        { id: 2, message_type: 1, content: "Resposta à campanha", private: true, created_at: 2 },
        { id: 3, message_type: 0, content: "Confirmar", status: "sent", created_at: 3 },
        { id: 4, message_type: 1, content: "Escolha:", status: "delivered", created_at: 4, content_attributes: { items: [{ title: "Loja" }, { title: "Domicílio" }] } },
    ]);
    assert.deepEqual(out.map(m => [m.id, m.status, m.visit, m.options]), [
        [1, "lida", true, undefined],
        [3, undefined, undefined, undefined],
        [4, "entregue", undefined, ["Loja", "Domicílio"]],
    ]);
});

test("mini chat: confirmação enviada pela campanha aparece mesmo antes de chegar ao Chatwoot", () => {
    const { withVisitSend } = loadTs("src/lib/chatwoot.ts");
    const old = [{ id: 5, at: "2026-11-30T17:28:00.000Z", from: "cliente", author: null, text: "Tudo bem" }];
    const send = { os: "4177147012", date: "14/12/2026", period: "manhã", sentAt: "2026-12-12T15:33:34.412Z" };
    const out = withVisitSend(old, send);
    assert.equal(out.length, 2);
    assert.equal(out[1].pending, true);
    assert.equal(out[1].visit, true);
    assert.match(out[1].text, /OS 4177147012 está confirmada para 14\/12\/2026, no período da manhã/);
    // Depois que o cliente responde, a mensagem real chega: não duplica.
    const real = { id: 9, at: "2026-12-12T15:33:30.000Z", from: "empresa", author: null, text: out[1].text, status: "lida" };
    const after = withVisitSend([...old, real], send);
    assert.equal(after.length, 2);
    assert.equal(after[1].visit, true);
    assert.equal(after[1].pending, undefined);
    // Uma confirmação antiga (envio anterior) não conta como a de agora.
    assert.equal(withVisitSend([{ ...real, at: "2026-12-01T10:00:00.000Z" }], send).length, 2);
    assert.equal(withVisitSend(old, null), old);
});
