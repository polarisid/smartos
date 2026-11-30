-- Ferramentas e insumos: controle de saída de estoque por técnico.
--  * stock_items: cadastro por unidade. kind 'ferramenta' (devolvível: fica "em posse" até voltar ou ser baixada) ou
--    'insumo' (consumível: só baixa o estoque). stock_qty é mantido pelos gatilhos abaixo a partir das movimentações
--    (nunca editado à mão) e pode ficar negativo: a retirada sempre é gravada, o painel só sinaliza.
--    Insumos podem ter uma regra de consumo (use_equipment / use_repair_codes / repairs_per_unit): o painel conta os
--    reparos do técnico desde a última entrega e avisa quando a fita (por exemplo) já rendeu o previsto.
--  * stock_movements: uma linha por saída (entrega ao técnico), entrada (reposição) ou ajuste (contagem de inventário).
--    Ferramenta devolvível: a própria linha da saída é "fechada" (closed_at/closed_as) na devolução ou na baixa.
--  * Quem pode: admin/master fazem tudo. Técnico e técnico de balcão só registram a PRÓPRIA saída, devolvem o que está
--    com eles e leem só as próprias movimentações. O perfil motorista NÃO usa estas tabelas (política RESTRICTIVE).
--  * O id da movimentação é gerado no aparelho (fila offline): reenviar a mesma saída não duplica (chave primária).
--  * created_by é TEXT (auth.uid()::text), como nas demais tabelas; technician_id é o id do cadastro de Técnicos
--    (que é o próprio auth.uid() quando o técnico tem login).

-- 1. Itens ---------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.stock_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    unidade_id UUID REFERENCES public.unidades(id),
    name TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('ferramenta', 'insumo')),
    unit TEXT NOT NULL DEFAULT 'un',
    stock_qty NUMERIC(12, 3) NOT NULL DEFAULT 0,
    min_qty NUMERIC(12, 3) NOT NULL DEFAULT 0 CHECK (min_qty >= 0),
    is_active BOOLEAN NOT NULL DEFAULT true,
    -- Regra de consumo (só faz sentido em insumo): quais reparos "gastam" o item.
    use_equipment TEXT CHECK (use_equipment IS NULL OR use_equipment IN ('TV/AV', 'DA')),
    use_repair_codes TEXT[] NOT NULL DEFAULT '{}',
    repairs_per_unit NUMERIC(10, 2) CHECK (repairs_per_unit IS NULL OR repairs_per_unit > 0),
    notes TEXT,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE UNIQUE INDEX IF NOT EXISTS stock_items_name_uniq ON public.stock_items (unidade_id, lower(name));

-- 2. Movimentações -------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.stock_movements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    unidade_id UUID REFERENCES public.unidades(id),
    item_id UUID NOT NULL REFERENCES public.stock_items(id) ON DELETE RESTRICT,
    kind TEXT NOT NULL CHECK (kind IN ('saida', 'entrada', 'ajuste')),
    -- saída/entrada: sempre positivo. ajuste: com sinal (+ sobra, - falta), nunca zero.
    quantity NUMERIC(12, 3) NOT NULL,
    technician_id TEXT,          -- para quem saiu (saída)
    technician_name TEXT,
    note TEXT,
    moved_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    -- Fechamento da saída de ferramenta devolvível.
    closed_at TIMESTAMP WITH TIME ZONE,
    closed_as TEXT CHECK (closed_as IS NULL OR closed_as IN ('devolvida', 'baixada')),
    closed_note TEXT,
    closed_by_name TEXT,
    created_by TEXT DEFAULT auth.uid()::text,
    created_by_name TEXT,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT timezone('utc'::text, now()),
    CONSTRAINT stock_movements_quantity_chk CHECK ((kind = 'ajuste' AND quantity <> 0) OR (kind <> 'ajuste' AND quantity > 0)),
    CONSTRAINT stock_movements_saida_tech_chk CHECK (kind <> 'saida' OR technician_id IS NOT NULL),
    CONSTRAINT stock_movements_closed_chk CHECK ((closed_at IS NULL) = (closed_as IS NULL))
);

CREATE INDEX IF NOT EXISTS stock_movements_item_idx ON public.stock_movements (item_id, moved_at DESC);
CREATE INDEX IF NOT EXISTS stock_movements_tech_idx ON public.stock_movements (technician_id, moved_at DESC);
CREATE INDEX IF NOT EXISTS stock_movements_open_idx ON public.stock_movements (item_id) WHERE closed_at IS NULL AND kind = 'saida';

-- 3. Estoque atual = soma das movimentações (mantido por gatilho) ---------------------------------------------------------
-- Efeito de uma linha no saldo: saída -q (+q se a ferramenta foi devolvida), entrada +q, ajuste +q (com sinal).
CREATE OR REPLACE FUNCTION public.stock_movement_effect(m public.stock_movements) RETURNS NUMERIC
LANGUAGE sql IMMUTABLE AS
$$ SELECT CASE m.kind
        WHEN 'saida' THEN -m.quantity + CASE WHEN m.closed_as = 'devolvida' THEN m.quantity ELSE 0 END
        ELSE m.quantity
    END $$;

CREATE OR REPLACE FUNCTION public.stock_movement_after_write()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        UPDATE public.stock_items SET stock_qty = stock_qty + public.stock_movement_effect(NEW) WHERE id = NEW.item_id;
    ELSIF TG_OP = 'DELETE' THEN
        UPDATE public.stock_items SET stock_qty = stock_qty - public.stock_movement_effect(OLD) WHERE id = OLD.item_id;
    ELSE
        UPDATE public.stock_items SET stock_qty = stock_qty + public.stock_movement_effect(NEW) - public.stock_movement_effect(OLD) WHERE id = NEW.item_id;
    END IF;
    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS stock_movement_after_write ON public.stock_movements;
CREATE TRIGGER stock_movement_after_write
    AFTER INSERT OR UPDATE OR DELETE ON public.stock_movements
    FOR EACH ROW EXECUTE FUNCTION public.stock_movement_after_write();

-- Antes de gravar: a unidade e o item precisam combinar, e só o fechamento da saída de ferramenta pode mudar depois.
CREATE OR REPLACE FUNCTION public.stock_movement_before_write()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    it public.stock_items%ROWTYPE;
BEGIN
    SELECT * INTO it FROM public.stock_items WHERE id = NEW.item_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'ESTOQUE_ITEM_INEXISTENTE: item não encontrado';
    END IF;

    IF TG_OP = 'INSERT' THEN
        IF NEW.unidade_id IS NULL THEN
            NEW.unidade_id := it.unidade_id;
        END IF;
        IF NEW.unidade_id IS DISTINCT FROM it.unidade_id THEN
            RAISE EXCEPTION 'ESTOQUE_UNIDADE: o item pertence a outra unidade';
        END IF;
        IF NEW.closed_at IS NOT NULL OR NEW.closed_as IS NOT NULL THEN
            RAISE EXCEPTION 'ESTOQUE_FECHAMENTO: a saída nasce em aberto';
        END IF;
        IF NOT it.is_active AND NEW.kind = 'saida' THEN
            RAISE EXCEPTION 'ESTOQUE_ITEM_INATIVO: este item está desativado';
        END IF;
        RETURN NEW;
    END IF;

    -- UPDATE: só devolução/baixa de ferramenta, uma vez.
    IF NEW.item_id IS DISTINCT FROM OLD.item_id
       OR NEW.kind IS DISTINCT FROM OLD.kind
       OR NEW.quantity IS DISTINCT FROM OLD.quantity
       OR NEW.technician_id IS DISTINCT FROM OLD.technician_id
       OR NEW.moved_at IS DISTINCT FROM OLD.moved_at
       OR NEW.unidade_id IS DISTINCT FROM OLD.unidade_id
       OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
        RAISE EXCEPTION 'ESTOQUE_IMUTAVEL: só é possível devolver ou dar baixa; para corrigir, apague e lance de novo';
    END IF;
    IF OLD.closed_at IS NOT NULL THEN
        RAISE EXCEPTION 'ESTOQUE_JA_FECHADA: esta saída já foi encerrada';
    END IF;
    IF NEW.closed_as IS NOT NULL THEN
        IF OLD.kind <> 'saida' OR it.kind <> 'ferramenta' THEN
            RAISE EXCEPTION 'ESTOQUE_SO_FERRAMENTA: só ferramenta devolvível pode ser devolvida';
        END IF;
        IF NEW.closed_as = 'baixada' AND public.user_role() NOT IN ('admin', 'master') THEN
            RAISE EXCEPTION 'ESTOQUE_BAIXA_ADMIN: só o administrador dá baixa';
        END IF;
        IF NEW.closed_at IS NULL THEN
            NEW.closed_at := now();
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS stock_movement_before_write ON public.stock_movements;
CREATE TRIGGER stock_movement_before_write
    BEFORE INSERT OR UPDATE ON public.stock_movements
    FOR EACH ROW EXECUTE FUNCTION public.stock_movement_before_write();

-- Ordem dos gatilhos BEFORE INSERT: o do Postgres é alfabético; "set_unidade_id" roda antes de "stock_movement_before_write".

-- 4. RLS -----------------------------------------------------------------------------------------------------------------
ALTER TABLE public.stock_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_movements ENABLE ROW LEVEL SECURITY;

-- Itens: todos da unidade leem (o técnico precisa da lista para retirar); só admin/master cadastram.
DROP POLICY IF EXISTS "stock_items: leitura" ON public.stock_items;
CREATE POLICY "stock_items: leitura" ON public.stock_items FOR SELECT USING (
    public.user_role() = 'master' OR unidade_id = public.user_unidade_id()
);
DROP POLICY IF EXISTS "stock_items: admin" ON public.stock_items;
CREATE POLICY "stock_items: admin" ON public.stock_items FOR ALL USING (
    public.user_role() = 'master' OR (public.user_role() = 'admin' AND unidade_id = public.user_unidade_id())
) WITH CHECK (
    public.user_role() = 'master' OR (public.user_role() = 'admin' AND unidade_id = public.user_unidade_id())
);

-- Movimentações: admin/master leem tudo da unidade; o técnico lê só as próprias (saídas dele).
DROP POLICY IF EXISTS "stock_movements: leitura" ON public.stock_movements;
CREATE POLICY "stock_movements: leitura" ON public.stock_movements FOR SELECT USING (
    public.user_role() = 'master'
    OR (unidade_id = public.user_unidade_id() AND (public.user_role() = 'admin' OR technician_id = auth.uid()::text))
);
-- Registro: admin/master qualquer movimentação; técnico só a própria saída, em nome dele.
DROP POLICY IF EXISTS "stock_movements: registro" ON public.stock_movements;
CREATE POLICY "stock_movements: registro" ON public.stock_movements FOR INSERT WITH CHECK (
    public.user_role() = 'master'
    OR (public.user_role() = 'admin' AND unidade_id = public.user_unidade_id())
    OR (
        unidade_id = public.user_unidade_id()
        AND kind = 'saida'
        AND technician_id = auth.uid()::text
        AND created_by = auth.uid()::text
    )
);
-- Devolver/dar baixa: admin/master em qualquer uma; técnico só devolve a própria que ainda está em aberto.
DROP POLICY IF EXISTS "stock_movements: encerrar" ON public.stock_movements;
CREATE POLICY "stock_movements: encerrar" ON public.stock_movements FOR UPDATE USING (
    public.user_role() = 'master'
    OR (public.user_role() = 'admin' AND unidade_id = public.user_unidade_id())
    OR (unidade_id = public.user_unidade_id() AND technician_id = auth.uid()::text AND closed_at IS NULL)
) WITH CHECK (
    public.user_role() = 'master'
    OR (public.user_role() = 'admin' AND unidade_id = public.user_unidade_id())
    OR (unidade_id = public.user_unidade_id() AND technician_id = auth.uid()::text AND closed_as = 'devolvida')
);
-- Apagar (corrigir lançamento errado; o gatilho devolve o efeito ao estoque): só admin/master.
DROP POLICY IF EXISTS "stock_movements: apagar (admin)" ON public.stock_movements;
CREATE POLICY "stock_movements: apagar (admin)" ON public.stock_movements FOR DELETE USING (
    public.user_role() = 'master' OR (public.user_role() = 'admin' AND unidade_id = public.user_unidade_id())
);

-- unidade_id automático no insert (a unidade de quem lança; o master informa a que está vendo).
DO $$
DECLARE
    t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['stock_items', 'stock_movements'] LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS set_unidade_id ON public.%I', t);
        EXECUTE format('CREATE TRIGGER set_unidade_id BEFORE INSERT ON public.%I FOR EACH ROW EXECUTE FUNCTION public.set_unidade_id_on_insert()', t);
    END LOOP;
END $$;

-- 5. Motorista fica de fora ------------------------------------------------------------------------------------------------
-- A migration 40 só fechou as tabelas que existiam naquele dia; as novas precisam da mesma política RESTRICTIVE.
DO $$
DECLARE
    t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['stock_items', 'stock_movements'] LOOP
        EXECUTE format('DROP POLICY IF EXISTS "driver: sem acesso" ON public.%I', t);
        EXECUTE format('CREATE POLICY "driver: sem acesso" ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING (NOT public.is_driver()) WITH CHECK (NOT public.is_driver())', t);
    END LOOP;
END $$;
