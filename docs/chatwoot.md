# Envio da confirmação de visita pelo Chatwoot

O SmartOS envia o modelo de WhatsApp `_agendamento_visita_reparo_` pela API do Chatwoot. Quem envia é o servidor; o token não vai para o navegador.

## Variáveis de ambiente

Coloque no `.env.local` (computador) e nas variáveis do servidor onde o app está publicado:

```
CHATWOOT_URL=https://endereco-do-chatwoot
CHATWOOT_ACCOUNT_ID=
CHATWOOT_API_TOKEN=
```

| Variável | Onde achar |
|---|---|
| `CHATWOOT_URL` | Endereço do Chatwoot no navegador |
| `CHATWOOT_ACCOUNT_ID` | Número depois de `/accounts/` no endereço |
| `CHATWOOT_API_TOKEN` | Configurações do perfil → Token de acesso |

Opcionais: `CHATWOOT_TEMPLATE_NAME` (padrão `_agendamento_visita_reparo_`) e `CHATWOOT_TEMPLATE_LANGUAGE` (padrão `pt_BR`).

Reinicie o app depois de mudar as variáveis. O envio direto também depende da integração com o outro sistema (de onde vem o telefone).

## Pela API de campanhas (recomendado)

Com a chave da API de campanhas (aba **API** da ferramenta de disparos), o envio passa por ela em vez de ir direto ao Chatwoot:

```
DISPAROS_API_KEY=
```

Opcional: `DISPAROS_API_URL` (padrão `https://campanhas.allybot.com.br/api/v1`). Com a chave preenchida, as variáveis `CHATWOOT_URL`, `CHATWOOT_ACCOUNT_ID` e `CHATWOOT_API_TOKEN` não são usadas no envio; sem ela, vale o envio direto acima.

### Uma chave por unidade

Cada unidade pode ter a própria chave em **Presets → Chave de disparo de WhatsApp (desta unidade)** (o master escolhe a unidade no topo antes). Assim cada unidade dispara em nome da sua conta/usuário, pelas caixas que esse usuário enxerga.

- Ordem: chave da unidade → `DISPAROS_API_KEY` do servidor → envio direto pelo Chatwoot.
- Ao salvar, o SmartOS confere a chave na API (lista as caixas) e avisa se a caixa da unidade não está entre as que a chave enxerga.
- A chave fica na tabela `unidade_disparos_keys` (migration 52), que só o servidor lê; a tela mostra apenas os 4 últimos caracteres.
- Se quem gerou a chave gerar outra, a antiga para na hora: cole a nova em Presets.

O que muda:

- Cada confirmação vira uma campanha de um contato só, com um `externalId` formado por unidade, OS, celular, data e período. Repetir o mesmo envio (clique duplo, queda de rede) não manda duas vezes.
- Antes de enviar, o SmartOS confere na API que o modelo está aprovado na caixa e tem 3 variáveis (a lista fica guardada 5 minutos).
- Contato bloqueado no Chatwoot ou descadastrado não recebe, e a tela avisa.
- Depois do envio, a janela mostra a situação (na fila, entregue, lida, respondida, falhou), consultando a cada 30 segundos até o fim.
- Em 429, 503 ou queda de rede, tenta de novo sozinho (até 3 vezes, esperando o `Retry-After` ou 2 s e 4 s).
- A chave é pessoal: as mensagens saem em nome de quem a gerou, só pelas caixas que essa pessoa enxerga. Gerar uma chave nova derruba a anterior na hora.

A caixa de cada unidade (abaixo) é o mesmo número de caixa do Chatwoot. O modo de teste (`CHATWOOT_TEST_PHONE`) também vale aqui; a ferramenta de disparos tem ainda uma caixa simulada, que não envia nada de verdade, e dá para usar o número dela em Presets para testar.

## Caixa de WhatsApp de cada unidade

Em **Presets → WhatsApp no Chatwoot (desta unidade)**, cole o endereço da caixa da unidade (ou só o número depois de `/inbox/`). O master escolhe a unidade no topo antes. Unidade sem caixa informada não envia direto: nunca é usado o número de outra.

Cada caixa precisa ter o modelo de agendamento aprovado, e o usuário do token precisa ter acesso a todas elas.

## Testar sem mandar para cliente

Acrescente `CHATWOOT_TEST_PHONE=` com o seu celular (DDD + número); para mais de um, separe por vírgula. Pela API de campanhas o teste vai para todos; pelo Chatwoot direto, só para o primeiro. Enquanto ele estiver preenchido, todo envio vai para esse número e a parada não é marcada. Apague a linha para valer de verdade.

## Número que não está na base

Quando a OS não tem celular (ou só tem fixo), a janela de confirmação mostra **Adicionar o celular do cliente** para admin e master. O número fica salvo para aquela OS na unidade e passa a valer em todo o SmartOS (Ver telefone, Confirmar todos, envio). Dá para **Trocar** ou **Remover** na mesma janela. Ele não vai para o outro sistema e é apagado depois de 180 dias.

Precisa da migration `57_os_manual_phones.sql` no Supabase.

## Variáveis do modelo

| Modelo | Valor enviado |
|---|---|
| `{{1}}` | Número da OS |
| `{{2}}` | Data da visita da parada |
| `{{3}}` | Turno: `manhã`, `tarde` ou `manhã ou tarde (horário comercial)` |

## Coleta ou troca de produto

A janela de envio tem a escolha **Visita técnica** ou **Coleta ou troca**. Serviço **RH** (coluna TS da parada ou, se vazia, o tipo de serviço no GSPN) e parada do tipo Coleta já abrem em "Coleta ou troca"; em "Confirmar todos" o tipo aparece em cada linha e dá para trocar.

Coleta/troca usa o modelo `coleta_troca_confirmacao` (com o botão Confirmar) e, enquanto ele não estiver aprovado na caixa da unidade, o antigo `coleta_troca_simultanea` (sem botão). O SmartOS escolhe sozinho a cada envio e acha o nome com ou sem `_` nas pontas. Os dois têm duas variáveis: `{{1}}` data e `{{2}}` período. Se a caixa não tiver nenhum dos dois aprovado, o envio é recusado com aviso.

## Como funciona

1. Procura o contato pelo celular (aceita cadastro com ou sem o nono dígito); sem ele, cria.
2. Usa a conversa em aberto na caixa do WhatsApp; sem ela, abre uma.
3. Envia o modelo e a parada fica como **mensagem enviada**.

## Confirmação automática pela resposta do cliente

Cada envio fica guardado na tabela `visit_confirmations` (migration 53): OS, celular, caixa, data, período e campanha. Quando o cliente responde no WhatsApp, o Chatwoot avisa o SmartOS e:

- **"Confirmar"** (botão do modelo), **"SIM"**, "ok", "confirmo"... → a parada fica **confirmada** (verde) nas rotas abertas da unidade, sem ninguém clicar.
- Qualquer outra resposta ("não vou estar", "posso remarcar?", "sim, mas só à tarde") → fica como **respondeu sem confirmar**, para alguém ler no Chatwoot. Na dúvida, não confirma.
- A janela de envio da parada mostra a última resposta (texto, celular e hora).
- A resposta vale para o envio mais recente daquele celular na mesma caixa, nos últimos 14 dias. Uma parada confirmada não volta atrás por outra resposta.
- No modo de teste a resposta aparece na janela marcada como teste, mas a parada não muda.

### Configurar

1. No servidor, crie `CHATWOOT_WEBHOOK_SECRET` com um texto longo e aleatório (o `.env.local` já tem um, só para a máquina local).
2. No Chatwoot: **Configurações → Integrações → Webhooks → Adicionar**, com o endereço
   `https://<endereço do SmartOS>/api/chatwoot/webhook?token=<CHATWOOT_WEBHOOK_SECRET>`
   e marque só o evento **Mensagem criada** (`message_created`).
3. Rode a migration `53_visit_confirmations.sql`.

O endereço precisa ser o do SmartOS publicado: o Chatwoot não alcança o `localhost`.

## Limites

- Só `admin` e `master` enviam, e só para celular cadastrado na OS (da base ou adicionado à mão).
- Endereço, conta e token são um só para o app; a caixa é por unidade. O nome do modelo também é um só.
- "Enviada" quer dizer que o Chatwoot aceitou. Falha de entrega do WhatsApp aparece na conversa, lá.

## Mini chat na janela de confirmação

Depois do envio, a janela de confirmação da parada mostra a conversa do cliente no WhatsApp, só para leitura.
O SmartOS lê a conversa direto do Chatwoot (`/api/chatwoot/conversation`) e atualiza a cada 15 s com a janela aberta.

- Precisa de `CHATWOOT_URL`, `CHATWOOT_ACCOUNT_ID` e `CHATWOOT_API_TOKEN` no servidor (Vercel). O token é o de um
  usuário do Chatwoot que esteja nas caixas das unidades (o ideal é um usuário só para o SmartOS).
- O número e a caixa vêm do registro do envio (`visit_confirmations`), nunca da tela: só aparece a conversa de quem
  recebeu a confirmação daquela OS, e só da caixa da unidade. Notas internas do Chatwoot não aparecem.
- Responder continua sendo pelo Chatwoot (link "Responder no Chatwoot" no topo do mini chat).
