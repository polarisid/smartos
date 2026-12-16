const test = require("node:test");
const assert = require("node:assert/strict");
const { loadTs } = require("./loadTs");

const { chatwootConfig, samePhone, sendVisitTemplate, ChatwootError } = loadTs("src/lib/chatwoot.ts");

const env = { CHATWOOT_URL: "https://chat.exemplo.com/app/accounts/3", CHATWOOT_ACCOUNT_ID: "3", CHATWOOT_INBOX_ID: "7", CHATWOOT_API_TOKEN: "token-de-teste" };
const config = { ...chatwootConfig(env), inboxId: 7 };
const input = { phone: "79999990000", name: "Maria", variables: ["417", "05/12/2026", "manhã"] };

/** Chatwoot de mentira: responde pela rota "MÉTODO caminho" e guarda o que foi pedido. */
function fake(routes) {
    const calls = [];
    const fetchImpl = async (url, init) => {
        const key = `${init.method} ${url.replace("https://chat.exemplo.com/api/v1/accounts/3", "")}`;
        calls.push({ key, body: init.body ? JSON.parse(init.body) : undefined, token: init.headers.api_access_token });
        const hit = routes[key];
        if (!hit) throw new Error("rota não prevista: " + key);
        const [status, data] = hit;
        return { ok: status < 400, status, json: async () => data };
    };
    return { calls, fetchImpl };
}

test("configuração: precisa de tudo e de https", () => {
    assert.equal(config.url, "https://chat.exemplo.com");
    assert.equal(chatwootConfig(env).inboxId, undefined); // a caixa vem da unidade
    assert.equal(config.templateName, "_agendamento_visita_reparo_");
    assert.equal(config.language, "pt_BR");
    assert.equal(chatwootConfig({ ...env, CHATWOOT_API_TOKEN: "" }), null);
    assert.equal(chatwootConfig({ ...env, CHATWOOT_ACCOUNT_ID: "abc" }), null);
    assert.equal(chatwootConfig({ ...env, CHATWOOT_URL: "http://chat.exemplo.com" }), null);
    assert.equal(chatwootConfig({}), null);
});

test("modo de teste: tudo vai para o número de teste; número inválido desliga o envio", async () => {
    const testing = { ...chatwootConfig({ ...env, CHATWOOT_TEST_PHONE: "+55 (11) 98888-7777" }), inboxId: 7 };
    assert.equal(testing.testPhone, "11988887777");
    assert.equal(chatwootConfig({ ...env, CHATWOOT_TEST_PHONE: "123" }), null);
    const { calls, fetchImpl } = fake({
        "GET /contacts/search?q=88887777": [200, { payload: [] }],
        "POST /contacts": [200, { payload: { contact: { id: 1 } } }],
        "GET /contacts/1/conversations": [200, { payload: [] }],
        "POST /conversations": [200, { id: 2 }],
    });
    await sendVisitTemplate(testing, input, fetchImpl);
    assert.equal(calls[1].body.phone_number, "+5511988887777");
    assert.equal(calls[1].body.name, "Teste SmartOS");
    assert.ok(!JSON.stringify(calls).includes("79999990000"));
});

test("mesmo celular com ou sem 55 e nono dígito", () => {
    assert.ok(samePhone("+557999990000", "79999990000"));
    assert.ok(samePhone("+5579999990000", "79999990000"));
    assert.ok(!samePhone("+5511999990000", "79999990000"));
    assert.ok(!samePhone(null, "79999990000"));
});

test("contato novo: cria o contato e a conversa já com o modelo", async () => {
    const { calls, fetchImpl } = fake({
        "GET /contacts/search?q=99990000": [200, { payload: [] }],
        "POST /contacts": [200, { payload: { contact: { id: 11 }, contact_inbox: { source_id: "5579999990000" } } }],
        "GET /contacts/11/conversations": [200, { payload: [] }],
        "POST /conversations": [200, { id: 99 }],
    });
    assert.deepEqual(await sendVisitTemplate(config, input, fetchImpl), { conversationId: 99 });
    assert.equal(calls[1].body.phone_number, "+5579999990000");
    const sent = calls[3].body;
    assert.equal(sent.source_id, "5579999990000");
    assert.deepEqual(sent.message.template_params.processed_params, { 1: "417", 2: "05/12/2026", 3: "manhã" });
    assert.match(sent.message.content, /OS 417 está confirmada para 05\/12\/2026, no período da manhã\./);
    assert.ok(calls.every(c => c.token === "token-de-teste"));
});

test("contato e conversa que já existem: manda a mensagem na conversa em aberto", async () => {
    const { calls, fetchImpl } = fake({
        "GET /contacts/search?q=99990000": [200, { payload: [{ id: 5, phone_number: "+557999990000", contact_inboxes: [{ source_id: "557999990000", inbox: { id: 7 } }] }] }],
        "GET /contacts/5/conversations": [200, { payload: [{ id: 1, inbox_id: 7, status: "resolved" }, { id: 2, inbox_id: 8, status: "open" }, { id: 3, inbox_id: 7, status: "pending" }] }],
        "POST /conversations/3/messages": [200, { id: 500 }],
    });
    assert.deepEqual(await sendVisitTemplate(config, input, fetchImpl), { conversationId: 3 });
    assert.equal(calls.length, 3);
    assert.equal(calls[2].body.message_type, "outgoing");
});

test("erros: token recusado não envia; falha no envio avisa que pode ter saído", async () => {
    const denied = fake({ "GET /contacts/search?q=99990000": [401, { error: "x" }] });
    await assert.rejects(sendVisitTemplate(config, input, denied.fetchImpl), e => e instanceof ChatwootError && !e.maybeSent && /token/.test(e.message));
    const broken = fake({
        "GET /contacts/search?q=99990000": [200, { payload: [{ id: 5, phone_number: "+5579999990000", contact_inboxes: [] }] }],
        "POST /contacts/5/contact_inboxes": [200, { source_id: "5579999990000" }],
        "GET /contacts/5/conversations": [200, { payload: [] }],
        "POST /conversations": [502, null],
    });
    await assert.rejects(sendVisitTemplate(config, input, broken.fetchImpl), e => e.maybeSent === true);
});

test("coleta/troca: usa o modelo aprovado na caixa, com data e período", async () => {
    const lib = loadTs("src/lib/chatwoot.ts");
    const config = { url: "https://chat.exemplo", accountId: "5", token: "t", templateName: "_agendamento_visita_reparo_", language: "pt_BR", testPhone: null, testPhones: [], inboxId: 24 };
    const calls = [];
    const fake = templates => async (url, init) => {
        calls.push({ url, body: init?.body ? JSON.parse(init.body) : null });
        let data = {};
        if (url.endsWith("/inboxes/24")) data = { message_templates: templates };
        else if (url.includes("/contacts/search")) data = { payload: [{ id: 7, phone_number: "+5579999990000", contact_inboxes: [{ inbox: { id: 24 }, source_id: "s" }] }] };
        else if (url.endsWith("/contacts/7/conversations")) data = { payload: [{ id: 31, inbox_id: 24, status: "open" }] };
        return { ok: true, status: 200, json: async () => data };
    };
    const input = { phone: "79999990000", name: "Maria", kind: "coleta", variables: ["4176", "20/12/2026", "tarde"] };
    await lib.sendVisitTemplate(config, input, fake([{ name: "coleta_troca_simultanea_", status: "APPROVED", language: "pt_BR" }]));
    const sent = calls.find(c => c.url.endsWith("/conversations/31/messages")).body;
    assert.equal(sent.template_params.name, "coleta_troca_simultanea_");
    assert.deepEqual(sent.template_params.processed_params, { "1": "20/12/2026", "2": "tarde" });

    calls.length = 0;
    await assert.rejects(lib.sendVisitTemplate(config, input, fake([{ name: "coleta_troca_simultanea_", status: "REJECTED", language: "pt_BR" }])), /não está aprovado/);
    assert.equal(calls.length, 1, "sem o modelo, não cria contato nem envia");
});

test("coleta/troca: o envio registrado aparece no mini chat com o texto de coleta", () => {
    const lib = loadTs("src/lib/chatwoot.ts");
    const send = { os: "4176", date: "20/12/2026", period: "coleta|tarde", sentAt: "2026-12-16T12:00:00Z" };
    const [only] = lib.withVisitSend([], send);
    assert.match(only.text, /coleta\/troca está agendada para o dia 20\/12\/2026, no período da tarde/);
    const there = { id: 9, at: "2026-12-16T12:00:05Z", from: "empresa", author: null, text: only.text };
    assert.deepEqual(lib.withVisitSend([there], send), [{ ...there, visit: true }]);
});

test("coleta/troca: o modelo com botão só entra depois de aprovado", async () => {
    const lib = loadTs("src/lib/chatwoot.ts");
    const config = { url: "https://chat.exemplo", accountId: "5", token: "t", templateName: "x", language: "pt_BR", testPhone: null, testPhones: [], inboxId: 25 };
    const nameSentWith = async status => {
        let name = null;
        const fetchImpl = async (url, init) => {
            let data = {};
            if (url.endsWith("/inboxes/25")) data = { message_templates: [
                { name: "_coleta_troca_simultanea_", status: "APPROVED", language: "pt_BR" },
                { name: "coleta_troca_confirmacao", status, language: "pt_BR" },
            ] };
            else if (url.includes("/contacts/search")) data = { payload: [{ id: 7, phone_number: "+5579999990000", contact_inboxes: [{ inbox: { id: 25 }, source_id: "s" }] }] };
            else if (url.endsWith("/contacts/7/conversations")) data = { payload: [{ id: 31, inbox_id: 25, status: "open" }] };
            else if (url.endsWith("/conversations/31/messages")) name = JSON.parse(init.body).template_params.name;
            return { ok: true, status: 200, json: async () => data };
        };
        await lib.sendVisitTemplate(config, { phone: "79999990000", name: "Maria", kind: "coleta", variables: ["4176", "20/12/2026", "tarde"] }, fetchImpl);
        return name;
    };
    assert.equal(await nameSentWith("PENDING"), "_coleta_troca_simultanea_");
    assert.equal(await nameSentWith("APPROVED"), "coleta_troca_confirmacao");
});
