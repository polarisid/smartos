# API de Ordens de Serviço e Rotas — SmartOS

Endpoint somente leitura para sistemas externos consultarem as rotas ativas e as OS que estão nelas.

## Endpoint

```
GET https://smartos-olive.vercel.app/api/service-orders
```

## Autenticação

Toda chamada precisa da chave de API, enviada de uma das duas formas:

- Cabeçalho `x-api-key: <CHAVE>`
- Cabeçalho `Authorization: Bearer <CHAVE>`

A chave é entregue pelo administrador do SmartOS, por canal privado. Ela libera os dados de **todas** as unidades:
não a publique em código de front-end, repositório público ou mensagem aberta.

## Parâmetros (opcionais)

| Parâmetro | Descrição |
|---|---|
| `unidade` (ou `asc`) | ID ou nome da unidade. Sem ele, retorna todas as unidades. Recomendado sempre informar. |

## Buscar por OS

`?os=<número>` (ou vários separados por vírgula, até 20) devolve só essas OS, **de qualquer data**, estejam ou não em
uma rota. Pode combinar com `?unidade=`. A resposta, nesse caso, é uma lista de **OS** (não de rotas):

```bash
curl -H "x-api-key: <CHAVE>" "https://smartos-olive.vercel.app/api/service-orders?os=4177124612"
```

Cada item traz os dados da OS mais `telefone`/`telefones` (ver abaixo), `status` (`Finalizada`, `Pendente` ou `Vai ser feita`), `technicianName`,
`unidadeId`/`unidadeNome` e `routes`: as rotas ativas em que a OS aparece (`id`, `name`, `technicianName`,
`plannedDate`, `departureDate`, `arrivalDate`). Lista vazia (`[]`) = OS não encontrada. A mesma OS pode existir em
unidades diferentes: filtre por `unidade` para pegar só uma.

## Telefone do cliente

Quando o SmartOS está ligado ao outro sistema (onde ficam as OS abertas com telefone), cada OS e cada parada (`stops`)
da resposta traz também:

| Campo | Descrição |
|---|---|
| `telefone` | O primeiro telefone, formatado (ex.: `(79) 99999-0000`). Se o texto original não pôde ser entendido, vem como estava. `null` se a OS não tem telefone lá |
| `telefones` | Lista com todos os telefones encontrados, formatados (vazia se não houver) |

O telefone vem do outro sistema no momento da chamada, não do cadastro do SmartOS. Se esse sistema estiver fora do ar,
a API responde normalmente, só com `telefone: null` e `telefones: []`. Sem a integração configurada no servidor, esses
campos não aparecem. O telefone é dado pessoal do cliente: use só para o contato do atendimento e não o repasse.

## Exemplo

```bash
curl -H "x-api-key: <CHAVE>" "https://smartos-olive.vercel.app/api/service-orders?unidade=<NOME DA UNIDADE>"
```

## Resposta (200)

Lista JSON de rotas ativas. Cada rota traz os campos da rota mais:

| Campo | Descrição |
|---|---|
| `unidadeId`, `unidadeNome`, `asc` | Unidade da rota |
| `createdAt`, `departureDate`, `arrivalDate` | Datas em ISO 8601 (podem faltar) |
| `serviceOrders` | Todas as OS da rota (cada uma com `status`, `technicianName`, `date` em ISO 8601 e os dados da OS) |
| `finalizadas` | OS com `status` = `Finalizada` |
| `pendentes` | OS com `status` = `Pendente` (tem motivo de pendência) |
| `a_fazer` | OS com `status` = `Vai ser feita` |

Só entram OS dos **últimos 6 meses**.

## Erros

| Código | Significado |
|---|---|
| 400 | `?os=` vazio ou com mais de 20 números |
| 401 | Chave ausente ou incorreta |
| 404 | Unidade informada não encontrada |
| 500 | Falha no servidor ou chave não configurada no servidor |

## Boas práticas

- Cada chamada lê todas as rotas ativas e 6 meses de OS. Consulte a cada alguns minutos, não a cada segundo, e filtre por `unidade`.
- Em caso de `5xx`, tente de novo com espera crescente (por exemplo 30 s, 1 min, 2 min).
- CORS está liberado (`GET`, `OPTIONS`), mas por segurança chame a API de um servidor, nunca do navegador do usuário final.
