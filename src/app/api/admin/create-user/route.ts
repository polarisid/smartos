import { createClient } from '@supabase/supabase-js';
import { NextRequest, NextResponse } from 'next/server';

function getSupabaseAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  return createClient(url, key, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

export async function POST(req: NextRequest) {
  try {
    // Validate the service role key is set
    if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
      return NextResponse.json(
        { error: 'Server misconfiguration: SUPABASE_SERVICE_ROLE_KEY not set.' },
        { status: 500 }
      );
    }

    // Rota com service role (ignora RLS): sem conferir quem chama, qualquer um criaria contas, até master.
    const callerToken = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    if (!callerToken) {
      return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 });
    }

    const supabaseAdmin = getSupabaseAdmin();

    const { data: callerData, error: callerError } = await supabaseAdmin.auth.getUser(callerToken);
    if (callerError || !callerData.user) {
      return NextResponse.json({ error: 'Sessão inválida.' }, { status: 401 });
    }
    const { data: callerProfile } = await supabaseAdmin
      .from('profiles')
      .select('role, unidade_id')
      .eq('id', callerData.user.id)
      .single();
    if (!callerProfile || (callerProfile.role !== 'admin' && callerProfile.role !== 'master')) {
      return NextResponse.json({ error: 'Sem permissão para criar usuários.' }, { status: 403 });
    }

    const body = await req.json();
    const { email, password, name, role } = body;
    let unidadeId = body.unidadeId;

    // Admin só cria gente na própria unidade e nunca um master; só o master escolhe a unidade e cria outro master.
    if (callerProfile.role === 'admin') {
      if (role === 'master') {
        return NextResponse.json({ error: 'Só um master pode criar outro master.' }, { status: 403 });
      }
      unidadeId = callerProfile.unidade_id;
    }

    if (!email || !password || !name || !role) {
      return NextResponse.json({ error: 'Todos os campos são obrigatórios.' }, { status: 400 });
    }

    const validRoles = ['admin', 'technician', 'counter_technician', 'master', 'driver'];
    if (!validRoles.includes(role)) {
      return NextResponse.json({ error: 'Função inválida.' }, { status: 400 });
    }

    // Toda função exceto 'master' precisa estar vinculada a uma unidade -
    // é o que a RLS usa pra isolar os dados dessa pessoa.
    if (role !== 'master' && !unidadeId) {
      return NextResponse.json({ error: 'Selecione a unidade para esse usuário.' }, { status: 400 });
    }

    // 1. Create auth user using admin API (no email confirmation, no session change)
    const { data: newUser, error: authError } = await supabaseAdmin.auth.admin.createUser({
      email,
      password,
      email_confirm: true, // Skip email confirmation
      user_metadata: { name },
    });

    if (authError) {
      // Map common Supabase admin errors to friendly messages
      if (authError.message.includes('already been registered')) {
        return NextResponse.json({ error: 'Este email já está em uso.' }, { status: 409 });
      }
      if (authError.message.includes('invalid')) {
        return NextResponse.json({ error: 'Email ou senha inválidos.' }, { status: 400 });
      }
      return NextResponse.json({ error: authError.message }, { status: 400 });
    }

    if (!newUser.user) {
      return NextResponse.json({ error: 'Falha ao criar usuário.' }, { status: 500 });
    }

    // 2. Create the profile record in the profiles table
    const { error: profileError } = await supabaseAdmin.from('profiles').insert({
      id: newUser.user.id,
      name,
      email: newUser.user.email,
      role,
      unidade_id: role === 'master' ? null : unidadeId,
    });

    if (profileError) {
      // If profile creation fails, clean up the auth user to avoid orphaned accounts
      await supabaseAdmin.auth.admin.deleteUser(newUser.user.id);
      console.error('Profile creation failed:', profileError);
      return NextResponse.json({ error: 'Falha ao criar perfil do usuário.' }, { status: 500 });
    }

    return NextResponse.json({ success: true, userId: newUser.user.id }, { status: 201 });
  } catch (error: any) {
    console.error('Create user API error:', error);
    return NextResponse.json({ error: 'Erro interno do servidor.' }, { status: 500 });
  }
}
