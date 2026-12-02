// fetch sem cache, para os clientes Supabase usados no servidor.
// O Next 14 guarda (Data Cache) as respostas dos fetch feitos dentro de rotas /api só com GET, mesmo com
// "dynamic = 'force-dynamic'": a leitura do banco ficava congelada na primeira resposta, também entre deploys.
export const noStoreFetch: typeof fetch = (input, init) => fetch(input, { ...init, cache: "no-store" });
