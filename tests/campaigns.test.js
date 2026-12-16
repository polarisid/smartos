const test = require("node:test");
const assert = require("node:assert/strict");
const { loadTs } = require("./loadTs");

const { campaignConfig, sendVisitCampaign, campaignStatus, describeVisitCampaign, visitExternalId, clearTemplateCache, CampaignError } = loadTs("src/lib/campaigns.ts");

const BASE = "https://campanhas.allybot.com.br/api/v1";
const config = campaignConfig({ DISPAROS_API_KEY: "chave-de-teste" });
const input = { inboxId: 10, unidadeId: "u1", phone: "79999990000", name: "Maria\nSilva", variables: ["417", "05/12/2026", "manhã"] };
const TEMPLATES = [{ name: "_agendamento_visita_reparo_", language: "pt_BR", headerType: "text", variablesCount: 3 }];

/** API de mentira: cada rota "MÉTODO caminho" responde a lista de respostas em ordem (a última se repete). */
function fake(routes) {
    const calls = [];
    const waits = [];
    const fetchImpl = async (url, init) => {
        const key = `${init.method} ${url.replace(BASE, "")}`;
        calls.push({ key, body: init.body ? JSON.parse(init.body) : undefined, apiKey: init.headers["X-API-Key"] });
        const list = routes[key];
        if (!list) throw new Error("rota não prevista: " + key);
        const next = list.length > 1 ? list.shift() : list[0];
        if (next === "network") throw new TypeError("fetch failed");
        const [status, data, headers = {}] = next;
        return { ok: status < 400, status, headers: { get: h => headers[h] ?? null }, json: async () => data };
    };
    return { calls, waits, deps: { fetchImpl, sleep: async ms => { waits.push(ms); } } };
}

test.beforeEach(() => clearTemplateCache());

test("configuração: precisa da chave; URL padrão e https", () => {
    assert.equal(config.url, BASE);
    assert.equal(config.templateName, "_agendamento_visita_reparo_");
    assert.equal(campaignConfig({}), null);
    assert.equal(campaignConfig({ DISPAROS_API_KEY: "x", DISPAROS_API_URL: "http://exemplo.com" }), null);
    assert.equal(campaignConfig({ DISPAROS_API_KEY: "x", CHATWOOT_TEST_PHONE: "123" }), null);
    assert.equal(campaignConfig({ DISPAROS_API_KEY: "x", CHATWOOT_TEST_PHONE: "+55 11 98888-7777" }).testPhone, "11988887777");
});

test("envio: confere o modelo, manda um contato com externalId estável e as 3 variáveis", async () => {
    const { calls, deps } = fake({
        "GET /integrations/inboxes/10/templates": [[200, TEMPLATES]],
        "POST /integrations/campaigns": [[201, { campaignId: "c1", status: "running", duplicated: false, valid: 1 }]],
    });
    const sent = await sendVisitCampaign(config, input, deps);
    assert.equal(sent.campaignId, "c1");
    const body = calls[1].body;
    assert.equal(body.inboxId, 10);
    assert.deepEqual(body.template, { name: "_agendamento_visita_reparo_", language: "pt_BR" });
    assert.deepEqual(body.variables, [{ position: 1, value: "417" }, { position: 2, value: "05/12/2026" }, { position: 3, value: "manhã" }]);
    assert.deepEqual(body.contacts, [{ phone: "5579999990000", nome: "Maria Silva" }]);
    assert.equal(body.externalId, visitExternalId({ unidadeId: "u1", serviceOrder: "417", phone: "79999990000", date: "05/12/2026", period: "manhã" }));
    assert.ok(body.externalId.length <= 120);
    assert.ok(calls.every(c => c.apiKey === "chave-de-teste"));
});

test("repetição com o mesmo externalId: 200 duplicated vale como sucesso; modelos vêm do cache", async () => {
    const { calls, deps } = fake({
        "GET /integrations/inboxes/10/templates": [[200, TEMPLATES]],
        "POST /integrations/campaigns": [[201, { campaignId: "c1", valid: 1 }], [200, { campaignId: "c1", status: "running", duplicated: true }]],
    });
    await sendVisitCampaign(config, input, deps);
    const again = await sendVisitCampaign(config, input, deps);
    assert.equal(again.duplicated, true);
    assert.equal(calls.filter(c => c.key.startsWith("GET")).length, 1);
    assert.equal(calls[1].body.externalId, calls[2].body.externalId);
});

test("modo de teste: vai para o número de teste e cada envio é novo", async () => {
    const testing = campaignConfig({ DISPAROS_API_KEY: "x", CHATWOOT_TEST_PHONE: "11988887777" });
    const { calls, deps } = fake({
        "GET /integrations/inboxes/10/templates": [[200, TEMPLATES]],
        "POST /integrations/campaigns": [[201, { campaignId: "c9", valid: 1 }]],
    });
    await sendVisitCampaign(testing, input, deps);
    assert.equal(calls[1].body.contacts[0].phone, "5511988887777");
    assert.match(calls[1].body.externalId, /^teste\|417\|\d+$/);
    assert.ok(!JSON.stringify(calls).includes("79999990000"));
});

test("modelo ausente ou com outro número de variáveis: não envia", async () => {
    const none = fake({ "GET /integrations/inboxes/10/templates": [[200, []]] });
    await assert.rejects(sendVisitCampaign(config, input, none.deps), e => e.code === "TEMPLATE_NOT_FOUND");
    assert.equal(none.calls.length, 1);
    clearTemplateCache();
    const wrong = fake({ "GET /integrations/inboxes/10/templates": [[200, [{ ...TEMPLATES[0], variablesCount: 2 }]]] });
    await assert.rejects(sendVisitCampaign(config, input, wrong.deps), e => e.code === "TEMPLATE_MISMATCH");
});

test("422 não se repete e vira mensagem pelo code", async () => {
    const { calls, deps } = fake({
        "GET /integrations/inboxes/10/templates": [[200, TEMPLATES]],
        "POST /integrations/campaigns": [[422, { error: { code: "EMPTY_AUDIENCE", message: "x" } }]],
    });
    await assert.rejects(sendVisitCampaign(config, input, deps), e => e instanceof CampaignError && e.code === "EMPTY_AUDIENCE" && /bloqueado/.test(e.message));
    assert.equal(calls.length, 2);
});

test("429: espera o Retry-After e tenta de novo; 503 e rede: espera crescente", async () => {
    const limited = fake({
        "GET /integrations/inboxes/10/templates": [[200, TEMPLATES]],
        "POST /integrations/campaigns": [[429, { error: { code: "RATE_LIMITED" } }, { "Retry-After": "7" }], [201, { campaignId: "c2", valid: 1 }]],
    });
    assert.equal((await sendVisitCampaign(config, input, limited.deps)).campaignId, "c2");
    assert.deepEqual(limited.waits, [7000]);

    clearTemplateCache();
    const flaky = fake({
        "GET /integrations/inboxes/10/templates": [[200, TEMPLATES]],
        "POST /integrations/campaigns": ["network", [503, { error: { code: "CHATWOOT_UNAVAILABLE" } }], [503, { error: { code: "CHATWOOT_UNAVAILABLE" } }]],
    });
    await assert.rejects(sendVisitCampaign(config, input, flaky.deps), e => e.code === "CHATWOOT_UNAVAILABLE");
    assert.deepEqual(flaky.waits, [2000, 4000]);
    assert.equal(flaky.calls.filter(c => c.key.startsWith("POST")).length, 3);
});

test("rede caiu em todas as tentativas do envio: pode ter saído", async () => {
    const { deps } = fake({
        "GET /integrations/inboxes/10/templates": [[200, TEMPLATES]],
        "POST /integrations/campaigns": ["network"],
    });
    await assert.rejects(sendVisitCampaign(config, input, deps), e => e.code === "NETWORK" && e.maybeSent === true);
});

test("status da campanha e frase para a tela", async () => {
    const { deps } = fake({
        "GET /integrations/campaigns/c1": [[200, { campaignId: "c1", status: "completed", counters: { total: 1, read: 1, replied: 0 } }]],
    });
    const s = await campaignStatus(config, "c1", deps);
    assert.equal(s.final, true);
    assert.equal(describeVisitCampaign(s), "Lida pelo cliente.");
    assert.equal(describeVisitCampaign({ status: "running", counters: { ...s.counters, read: 0, queued: 1 } }), "Na fila de envio (se estiver fora do horário de envio da conta, sai quando ele abrir).");
    await assert.rejects(campaignStatus(config, "../x", deps), e => e.code === "CAMPAIGN_NOT_FOUND");
});

test("chave da unidade tem prioridade sobre a geral; cache de modelos separado por chave", async () => {
    const env = { DISPAROS_API_KEY: "chave-geral" };
    assert.equal(campaignConfig(env, "chave-unidade-a").apiKey, "chave-unidade-a");
    assert.equal(campaignConfig(env, null).apiKey, "chave-geral");
    assert.equal(campaignConfig({}, "chave-unidade-a").apiKey, "chave-unidade-a");
    assert.equal(campaignConfig({}, ""), null);
    const a = fake({ "GET /integrations/inboxes/10/templates": [[200, TEMPLATES]], "POST /integrations/campaigns": [[201, { campaignId: "a1", valid: 1 }]] });
    await sendVisitCampaign(campaignConfig(env, "chave-unidade-a"), input, a.deps);
    const b = fake({ "GET /integrations/inboxes/10/templates": [[200, TEMPLATES]], "POST /integrations/campaigns": [[201, { campaignId: "b1", valid: 1 }]] });
    await sendVisitCampaign(campaignConfig(env, "chave-unidade-b"), input, b.deps);
    assert.ok(a.calls.every(c => c.apiKey === "chave-unidade-a"));
    assert.ok(b.calls.every(c => c.apiKey === "chave-unidade-b"));
    assert.equal(b.calls[0].key, "GET /integrations/inboxes/10/templates");
});

test("final da chave para a tela e lista de caixas", async () => {
    const { keyHint, listInboxes } = loadTs("src/lib/campaigns.ts");
    assert.equal(keyHint("abcdefgh1234"), "…1234");
    assert.equal(keyHint("curta"), "");
    const { deps } = fake({ "GET /integrations/inboxes": [[200, [{ id: 12, name: "Caixa de teste", simulated: true }]]] });
    assert.deepEqual(await listInboxes(config, deps), [{ id: 12, name: "Caixa de teste", simulated: true }]);
});

test("erro 500 no envio: avisa que pode ter saído; 4xx não", async () => {
    const { deps } = fake({
        "GET /integrations/inboxes/10/templates": [[200, TEMPLATES]],
        "POST /integrations/campaigns": [[500, { error: { code: "INTERNAL_ERROR" } }]],
    });
    await assert.rejects(sendVisitCampaign(config, input, deps), e => e.code === "INTERNAL_ERROR" && e.maybeSent === true);
});

test("modo de teste com vários números: a campanha vai para todos; um inválido desliga", async () => {
    const { parseTestPhones } = loadTs("src/lib/campaigns.ts");
    assert.deepEqual(parseTestPhones("98987132829, +55 11 95179-6700"), ["98987132829", "11951796700"]);
    assert.equal(parseTestPhones("98987132829,123"), undefined);
    assert.deepEqual(parseTestPhones(""), []);
    const testing = campaignConfig({ DISPAROS_API_KEY: "x", CHATWOOT_TEST_PHONE: "98987132829,11951796700" });
    assert.equal(testing.testPhone, "98987132829");
    const { calls, deps } = fake({
        "GET /integrations/inboxes/10/templates": [[200, TEMPLATES]],
        "POST /integrations/campaigns": [[201, { campaignId: "c7", valid: 2 }]],
    });
    await sendVisitCampaign(testing, input, deps);
    assert.deepEqual(calls[1].body.contacts.map(c => c.phone), ["5598987132829", "5511951796700"]);
    assert.ok(!JSON.stringify(calls).includes("79999990000"));
});

test("coleta/troca: campanha com o modelo da caixa e duas variáveis", async () => {
    const lib = loadTs("src/lib/campaigns.ts");
    const config = { url: "https://campanhas.exemplo/api/v1", apiKey: "chave-coleta", templateName: "_agendamento_visita_reparo_", language: "pt_BR", testPhone: null, testPhones: [] };
    let body = null;
    const fetchImpl = async (url, init) => {
        if (init.method === "POST") { body = JSON.parse(init.body); return { ok: true, status: 201, json: async () => ({ campaignId: "c1", status: "queued", valid: 1 }) }; }
        return { ok: true, status: 200, json: async () => [
            { name: "_agendamento_visita_reparo_", language: "pt_BR", headerType: "text", variablesCount: 3 },
            { name: "coleta_troca_simultanea_", language: "pt_BR", headerType: "text", variablesCount: 2 },
        ] };
    };
    lib.clearTemplateCache();
    const input = { inboxId: 24, unidadeId: "u1", phone: "79999990000", name: "Maria", variables: ["4176", "20/12/2026", "tarde"] };
    const result = await lib.sendVisitCampaign(config, { ...input, kind: "coleta" }, { fetchImpl });
    assert.equal(body.template.name, "coleta_troca_simultanea_");
    assert.deepEqual(body.variables, [{ position: 1, value: "20/12/2026" }, { position: 2, value: "tarde" }]);
    assert.match(body.name, /^Confirmação de visita \(coleta\/troca\) OS 4176$/);
    const visita = await lib.sendVisitCampaign(config, input, { fetchImpl });
    assert.notEqual(result.externalId, visita.externalId, "visita e coleta no mesmo dia são envios diferentes");
    assert.equal(body.template.name, "_agendamento_visita_reparo_");
    assert.equal(body.variables.length, 3);
});

test("coleta/troca: a campanha prefere o modelo com botão e ignora o que está em análise", async () => {
    const lib = loadTs("src/lib/campaigns.ts");
    const config = { url: "https://campanhas.exemplo/api/v1", apiKey: "chave-botao", templateName: "x", language: "pt_BR", testPhone: null, testPhones: [] };
    const nameSentWith = async status => {
        let name = null;
        const fetchImpl = async (url, init) => {
            if (init.method === "POST") { name = JSON.parse(init.body).template.name; return { ok: true, status: 201, json: async () => ({ campaignId: "c1", status: "queued", valid: 1 }) }; }
            return { ok: true, status: 200, json: async () => [
                { name: "_coleta_troca_simultanea_", language: "pt_BR", headerType: "text", variablesCount: 2 },
                { name: "coleta_troca_confirmacao", language: "pt_BR", headerType: "text", variablesCount: 2, ...(status ? { status } : {}) },
            ] };
        };
        lib.clearTemplateCache();
        await lib.sendVisitCampaign(config, { inboxId: 25, unidadeId: "u1", phone: "79999990000", name: "Maria", kind: "coleta", variables: ["4176", "20/12/2026", "tarde"] }, { fetchImpl });
        return name;
    };
    assert.equal(await nameSentWith("PENDING"), "_coleta_troca_simultanea_");
    assert.equal(await nameSentWith("APPROVED"), "coleta_troca_confirmacao");
    assert.equal(await nameSentWith(null), "coleta_troca_confirmacao");
});
