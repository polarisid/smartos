"use client"

import React, { useEffect, memo } from "react"
import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { useAuth } from "@/context/AuthContext"
import {
  SidebarProvider,
  useSidebar,
  Sidebar,
  SidebarHeader,
  SidebarFooter,
  SidebarInset,
  SidebarTrigger,
} from "@/components/ui/sidebar"
import { Button } from "@/components/ui/button"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useToast } from "@/hooks/use-toast"
import { supabase } from "@/lib/supabase"
import { LogOut, Loader2, Building2, Search, KeyRound, Copy, Check, Shuffle } from "lucide-react"
import { Logo } from "@/components/Logo"
import { AdminNav } from "@/components/AdminNav"
import { AdminTopbar, ThemeButton } from "@/components/admin/AdminTopbar"
import { useAdminTheme } from "@/components/admin/useAdminTheme"
import { unidadeService, UNIDADES_CHANGED_EVENT } from "@/services/supabase/unidadeService"
import { type Unidade } from "@/lib/data"

// Atalho pra qualquer admin/master trocar a própria senha sem precisar se
// achar na tabela de Usuários - a mesma rota já valida no servidor que
// trocar a própria senha é sempre permitido, independente do papel.
function ChangeOwnPasswordButton() {
    const { user } = useAuth();
    const { toast } = useToast();
    const [isOpen, setIsOpen] = React.useState(false);
    const [isSubmitting, setIsSubmitting] = React.useState(false);
    const [newPassword, setNewPassword] = React.useState<string | null>(null);
    const [copied, setCopied] = React.useState(false);
    const [passwordInput, setPasswordInput] = React.useState('');

    const handleOpen = () => {
        setNewPassword(null);
        setCopied(false);
        setPasswordInput('');
        setIsOpen(true);
    };

    const handleGenerateSuggestion = () => {
        setPasswordInput(crypto.randomUUID().replace(/-/g, '').slice(0, 14));
    };

    const handleSave = async () => {
        if (!user) return;
        if (passwordInput && passwordInput.length < 6) {
            toast({ variant: "destructive", title: "Senha muito curta", description: "Use pelo menos 6 caracteres." });
            return;
        }
        setIsSubmitting(true);
        try {
            const { data: { session } } = await supabase.auth.getSession();
            const res = await fetch('/api/admin/reset-password', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session?.access_token || ''}` },
                body: JSON.stringify({ userId: user.id, ...(passwordInput ? { newPassword: passwordInput } : {}) }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Falha ao trocar senha.');
            setNewPassword(data.newPassword);
        } catch (error: any) {
            toast({ variant: "destructive", title: "Erro ao trocar senha", description: error.message });
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleCopy = () => {
        if (!newPassword) return;
        navigator.clipboard.writeText(newPassword).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        });
    };

    return (
        <>
            <Button variant="ghost" size="icon" className="h-8 w-8 text-sidebar-foreground/50 hover:text-sidebar-foreground hover:bg-sidebar-accent transition-colors" onClick={handleOpen} title="Trocar minha senha">
                <KeyRound className="w-4 h-4" />
            </Button>
            <Dialog open={isOpen} onOpenChange={setIsOpen}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Trocar minha senha</DialogTitle>
                        <DialogDescription>
                            Defina sua nova senha (ou gere uma aleatória). A senha atual deixa de funcionar imediatamente.
                        </DialogDescription>
                    </DialogHeader>
                    <div className="grid gap-4 py-4">
                        {newPassword ? (
                            <div className="space-y-2">
                                <Label>Nova senha (copie agora - não será mostrada de novo)</Label>
                                <div className="flex items-center gap-2">
                                    <Input readOnly value={newPassword} className="font-mono" />
                                    <Button type="button" variant="outline" size="icon" onClick={handleCopy}>
                                        {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                                    </Button>
                                </div>
                            </div>
                        ) : (
                            <div className="space-y-2">
                                <Label htmlFor="own-new-password">Nova senha</Label>
                                <div className="flex items-center gap-2">
                                    <Input
                                        id="own-new-password"
                                        value={passwordInput}
                                        onChange={(e) => setPasswordInput(e.target.value)}
                                        placeholder="Digite a nova senha (mín. 6 caracteres)"
                                        className="font-mono"
                                    />
                                    <Button type="button" variant="outline" size="icon" onClick={handleGenerateSuggestion} title="Gerar senha aleatória">
                                        <Shuffle className="h-4 w-4" />
                                    </Button>
                                </div>
                                <p className="text-xs text-muted-foreground">Deixe em branco para gerar uma senha aleatória automaticamente.</p>
                            </div>
                        )}
                    </div>
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setIsOpen(false)}>{newPassword ? 'Fechar' : 'Cancelar'}</Button>
                        {!newPassword && (
                            <Button onClick={handleSave} disabled={isSubmitting}>
                                {isSubmitting ? 'Salvando...' : 'Salvar Senha'}
                            </Button>
                        )}
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </>
    );
}

// Dropdown só pra master "entrar" numa unidade específica e ver os dados
// filtrados como se fosse o admin dela - sem isso, master vê tudo misturado
// de todas as unidades ao mesmo tempo, o que não ajuda no dia a dia.
function UnidadeSwitcher({ className = "bg-sidebar-accent/40 border-sidebar-border text-sidebar-foreground" }: { className?: string }) {
    const { activeUnidadeId, setActiveUnidadeId } = useAuth();
    const [unidades, setUnidades] = React.useState<Unidade[]>([]);

    React.useEffect(() => {
        const load = () => unidadeService.getAll().then(setUnidades).catch(() => {});
        load();
        window.addEventListener(UNIDADES_CHANGED_EVENT, load);
        return () => window.removeEventListener(UNIDADES_CHANGED_EVENT, load);
    }, []);

    return (
        <Select
            value={activeUnidadeId ?? "all"}
            onValueChange={(v) => setActiveUnidadeId(v === "all" ? null : v)}
        >
            <SelectTrigger className={`h-8 text-xs ${className}`}>
                <Building2 className="h-3.5 w-3.5 mr-1.5 text-sidebar-primary shrink-0" />
                <SelectValue placeholder="Todas as unidades" />
            </SelectTrigger>
            <SelectContent>
                <SelectItem value="all">Todas as unidades</SelectItem>
                {unidades.map(u => (
                    <SelectItem key={u.id} value={u.id}>{u.nome}</SelectItem>
                ))}
            </SelectContent>
        </Select>
    );
}

// Tela de carregamento com a identidade do app (logo + gradiente), em vez de
// texto solto num fundo em branco - é a primeira coisa que aparece em toda
// navegação, então vale a mesma atenção visual do resto do painel.
function AppLoadingScreen({ message }: { message: string }) {
  return (
    <div className="relative min-h-screen flex items-center justify-center overflow-hidden bg-sidebar">
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(circle at 15% 20%, rgba(23,233,176,0.10), transparent 40%), radial-gradient(circle at 85% 80%, rgba(76,111,255,0.14), transparent 40%)",
        }}
      />
      <div className="relative z-10 flex flex-col items-center gap-5">
        <div className="relative flex items-center justify-center">
          <span className="absolute inline-flex h-16 w-16 rounded-3xl border-2 border-[#17E9B0]/25 animate-ping" />
          <Logo size={44} />
        </div>
        <div className="flex items-center gap-2 text-sidebar-foreground/70 text-sm font-medium">
          <Loader2 className="h-4 w-4 animate-spin text-[#17E9B0]" />
          {message}
        </div>
      </div>
    </div>
  )
}

// Cabeçalho do celular: menu, logo e, para o master, a troca de unidade sem precisar abrir o menu.
function MobileHeader({ dark, onToggleTheme, onSearch }: { dark: boolean; onToggleTheme: () => void; onSearch: () => void }) {
    const { appUser } = useAuth();
    const button = "h-10 w-10 shrink-0 text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground";
    return (
        <header className="px-3 py-2.5 border-b border-sidebar-border flex items-center gap-3 bg-sidebar md:hidden sticky top-0 z-50 shadow-sm">
            <SidebarTrigger className="h-10 w-10 shrink-0 text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground" />
            <Logo size={26} withWordmark wordmarkClassName="text-lg text-sidebar-foreground" />
            {appUser?.role === 'master' && (
                <div className="ml-auto w-32 min-w-0"><UnidadeSwitcher /></div>
            )}
            <div className={`flex shrink-0 ${appUser?.role === 'master' ? '' : 'ml-auto'}`}>
                <Button variant="ghost" size="icon" className={button} onClick={onSearch} aria-label="Buscar"><Search /></Button>
                <ThemeButton dark={dark} onToggle={onToggleTheme} className={button} />
            </div>
        </header>
    );
}

// Fecha o menu lateral do celular ao navegar (antes ele ficava aberto cobrindo a tela nova).
function CloseMobileMenuOnNavigate() {
    const pathname = usePathname();
    const { setOpenMobile } = useSidebar();
    React.useEffect(() => { setOpenMobile(false); }, [pathname, setOpenMobile]);
    return null;
}

const AdminSidebar = memo(function AdminSidebar({children}: {children: React.ReactNode}) {
    const pathname = usePathname()
    const { user, logout, appUser } = useAuth();
    const { dark, toggle: toggleTheme } = useAdminTheme();
    const [searchOpen, setSearchOpen] = React.useState(false);
    const isMaster = appUser?.role === 'master';
    // Menu recolhido em ícones: a escolha fica guardada no aparelho.
    const [menuOpen, setMenuOpen] = React.useState(() => typeof window === 'undefined' || localStorage.getItem('adminMenu') !== 'icons');
    const changeMenu = React.useCallback((open: boolean) => {
        setMenuOpen(open);
        localStorage.setItem('adminMenu', open ? 'full' : 'icons');
    }, []);

    const handleLogout = async () => {
        try {
            await logout();
        } catch (error) {
            console.error("Failed to log out", error);
        }
    };

    return (
        <SidebarProvider open={menuOpen} onOpenChange={changeMenu}>
            <CloseMobileMenuOnNavigate />
            <Sidebar collapsible="icon" className="border-r border-sidebar-border bg-sidebar overflow-x-hidden">
                <SidebarHeader>
                    <div className="flex items-center gap-3 p-2 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:p-0">
                        <Logo size={30} />
                        <div className="leading-tight group-data-[collapsible=icon]:hidden">
                            <p className="font-headline font-semibold text-sidebar-foreground">smart<span className="text-[#17E9B0]">OS</span></p>
                            <p className="text-[10px] font-mono uppercase tracking-widest text-sidebar-foreground/50">Painel Admin</p>
                        </div>
                    </div>
                    {/* No computador a troca de unidade fica na barra do topo; aqui só no menu do celular. */}
                    {isMaster && (
                        <div className="px-2 pb-1 md:hidden">
                            <UnidadeSwitcher />
                        </div>
                    )}
                </SidebarHeader>
                <AdminNav pathname={pathname} isMaster={isMaster} />
                <SidebarFooter>
                    <div className="flex items-center justify-between p-3 m-2 rounded-xl bg-sidebar-accent/50 border border-sidebar-border hover:bg-sidebar-accent transition-colors group-data-[collapsible=icon]:m-0 group-data-[collapsible=icon]:flex-col group-data-[collapsible=icon]:gap-2 group-data-[collapsible=icon]:p-0 group-data-[collapsible=icon]:border-0 group-data-[collapsible=icon]:bg-transparent">
                        <div className="flex items-center gap-3 overflow-hidden">
                            <Avatar className="h-9 w-9 border-2 border-sidebar-primary/30">
                                <AvatarImage src="https://placehold.co/40x40.png" alt="Admin" data-ai-hint="user avatar" />
                                <AvatarFallback className="bg-sidebar-primary/15 text-sidebar-primary font-bold">{appUser?.name?.charAt(0).toUpperCase()}</AvatarFallback>
                            </Avatar>
                            <span className="font-medium text-sm truncate text-sidebar-foreground group-data-[collapsible=icon]:hidden">{appUser?.name || user?.email}</span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0 group-data-[collapsible=icon]:flex-col">
                            <ChangeOwnPasswordButton />
                            <Button variant="ghost" size="icon" className="h-8 w-8 text-sidebar-foreground/50 hover:text-destructive hover:bg-destructive/10 transition-colors" onClick={handleLogout}>
                               <LogOut className="w-4 h-4" />
                            </Button>
                        </div>
                    </div>
                </SidebarFooter>
            </Sidebar>

            <div className="flex-1 flex flex-col min-h-screen min-w-0">
                <MobileHeader dark={dark} onToggleTheme={toggleTheme} onSearch={() => setSearchOpen(true)} />
                <AdminTopbar
                    pathname={pathname} isMaster={isMaster} dark={dark} onToggleTheme={toggleTheme}
                    searchOpen={searchOpen} onSearchOpenChange={setSearchOpen}
                    unidade={isMaster ? <UnidadeSwitcher className="h-9 bg-card/60" /> : undefined}
                />
                <SidebarInset className="min-h-0 bg-transparent">{children}</SidebarInset>
            </div>
        </SidebarProvider>
    )
});

export default function AdminLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const { user, loading, appUser } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    // Don't do anything while loading or on the login page itself.
    if (loading || pathname === '/admin/login') return;

    // If loading is done and there's no user, redirect to login.
    if (!user) {
      router.push('/admin/login');
      return;
    }
    
    // If loading is done and there IS a user, but they are not an admin/master
    // (either no appUser doc or role isn't one of those), redirect with an error.
    if (!appUser || !['admin', 'master'].includes(appUser.role)) {
      router.push('/?error=permission_denied');
    }
  }, [user, appUser, loading, router, pathname]);

  if (loading) {
    return <AppLoadingScreen message="Verificando permissões..." />
  }

  if (pathname === '/admin/login') {
    return (
      <main className="relative min-h-screen flex items-center justify-center p-4 bg-sidebar overflow-hidden">
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              "radial-gradient(circle at 15% 20%, rgba(23,233,176,0.10), transparent 40%), radial-gradient(circle at 85% 80%, rgba(76,111,255,0.14), transparent 40%)",
          }}
        />
        <div className="relative z-10 w-full">{children}</div>
      </main>
    )
  }
  
  // If the user is an admin or master, show the content.
  if (user && appUser && ['admin', 'master'].includes(appUser.role)) {
    return <AdminSidebar>{children}</AdminSidebar>
  }

  // In all other cases (e.g., redirecting, or a non-admin somehow gets here),
  // show the loading message to prevent a blank screen.
  return <AppLoadingScreen message="Verificando permissões..." />;
}
