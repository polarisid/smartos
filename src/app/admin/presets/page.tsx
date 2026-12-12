
"use client";

import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PlusCircle, Edit, Trash2, Bookmark, Save, Webhook } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { configService } from "@/services/supabase/configService";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { type Preset } from "@/lib/data";
import { presetService } from "@/services/supabase/presetService";
import { usePresets, useCodes, useVisitTemplate } from "@/hooks/queries";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/context/AuthContext";
import { RouteConfirmationTemplateCard } from "@/components/routes/RouteConfirmationTemplateCard";
import { ChatwootInboxCard } from "@/components/routes/ChatwootInboxCard";
import { DisparosKeyCard } from "@/components/routes/DisparosKeyCard";
import { ListSkeleton } from "@/components/ui/list-skeleton";

type CodeItem = { code: string; description: string; };
type CodeCategory = { "TV/AV": CodeItem[]; "DA": CodeItem[]; };

type FormData = Omit<Preset, 'id'>;

const defaultVisitTemplate = `Olá, bom dia! Somos da assistência técnica autorizada Samsung. Referente ao seu atendimento da ordem de serviço {{serviceOrder}}, para o cliente {{consumerName}} na cidade de {{city}}. Poderia me confirmar a sua localização?`;

function WebhookManagement() {
    const { toast } = useToast();
    const { appUser, activeUnidadeId } = useAuth();
    const isMaster = appUser?.role === 'master';
    const unidadeParaConfig = isMaster ? activeUnidadeId : undefined;
    const [webhookUrl, setWebhookUrl] = useState('');
    const [isLoading, setIsLoading] = useState(true);
    const [isSubmitting, setIsSubmitting] = useState(false);

    useEffect(() => {
        if (isMaster && !activeUnidadeId) {
            setIsLoading(false);
            return;
        }
        const fetchWebhookConfig = async () => {
            setIsLoading(true);
            try {
                const url = await configService.getWebhookUrl(unidadeParaConfig);
                setWebhookUrl(url || '');
            } catch (error) {
                console.error("Error fetching webhook config:", error);
                toast({ variant: "destructive", title: "Erro", description: "Não foi possível carregar a URL do webhook." });
            } finally {
                setIsLoading(false);
            }
        };
        fetchWebhookConfig();
    }, [toast, unidadeParaConfig]);

    const handleSaveWebhook = async () => {
        if (isMaster && !activeUnidadeId) {
            toast({ variant: "destructive", title: "Selecione uma unidade", description: "Escolha uma unidade no seletor no topo antes de salvar." });
            return;
        }
        setIsSubmitting(true);
        try {
            await configService.setWebhookUrl(webhookUrl, unidadeParaConfig);
            toast({ title: "Configuração do Webhook salva!" });
        } catch (error) {
            console.error("Error saving webhook config:", error);
            toast({ variant: "destructive", title: "Erro ao salvar", description: "Não foi possível salvar a URL do webhook." });
        } finally {
            setIsSubmitting(false);
        }
    };
    
    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex items-center gap-2"><Webhook /> Gerenciamento de Webhook</CardTitle>
                <CardDescription>
                    Configure a URL para receber notificações via webhook quando eventos como 'nova rota' ou 'novo retorno' ocorrerem.
                </CardDescription>
            </CardHeader>
            <CardContent>
                <div className="space-y-2">
                    <Label htmlFor="webhook-url">URL do Webhook</Label>
                    <Input 
                        id="webhook-url"
                        placeholder="https://seu-servico.com/webhook"
                        value={webhookUrl}
                        onChange={(e) => setWebhookUrl(e.target.value)}
                        disabled={isLoading || isSubmitting}
                    />
                     <p className="text-xs text-muted-foreground">
                        Deixe em branco para desativar as notificações via webhook.
                    </p>
                </div>
            </CardContent>
            <CardFooter>
                <Button onClick={handleSaveWebhook} disabled={isLoading || isSubmitting}>
                    <Save className="mr-2 h-4 w-4" /> {isSubmitting ? "Salvando..." : "Salvar Webhook"}
                </Button>
            </CardFooter>
        </Card>
    );
}


export default function PresetsPage() {
    const queryClient = useQueryClient();
    const { appUser, activeUnidadeId } = useAuth();
    const isMaster = appUser?.role === 'master';
    const unidadeParaConfig = isMaster ? activeUnidadeId : undefined;
    const { data: contextPresets = [], isLoading: loadingPresets } = usePresets();
    const { data: codes = { symptomCodes: { "TV/AV": [], "DA": [] }, repairCodes: { "TV/AV": [], "DA": [] } }, isLoading: loadingCodes } = useCodes();
    const { symptomCodes, repairCodes } = codes;
    const { data: contextVisitTemplate = "", isLoading: loadingTemplate } = useVisitTemplate();
    const contextLoading = loadingPresets || loadingCodes || loadingTemplate;
    const [presets, setPresets] = useState<Preset[]>([]);
    
    const [selectedPreset, setSelectedPreset] = useState<Preset | null>(null);
    const [dialogMode, setDialogMode] = useState<'add' | 'edit'>('add');
    const [isFormDialogOpen, setIsFormDialogOpen] = useState(false);
    const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
    
    const [formData, setFormData] = useState<FormData>({
        name: '',
        equipmentType: 'TV/AV',
        symptomCode: '',
        repairCode: '',
        replacedPart: '',
        observations: ''
    });

    const [visitTemplate, setVisitTemplate] = useState(contextVisitTemplate || defaultVisitTemplate);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const { toast } = useToast();

    // Seed from context
    useEffect(() => { setPresets([...contextPresets]); }, [contextPresets]);
    useEffect(() => { if (contextVisitTemplate) setVisitTemplate(contextVisitTemplate); }, [contextVisitTemplate]);

    const handleOpenAddDialog = () => {
        setDialogMode('add');
        setSelectedPreset(null);
        setFormData({ name: '', equipmentType: 'TV/AV', symptomCode: '', repairCode: '', replacedPart: '', observations: '' });
        setIsFormDialogOpen(true);
    };

    const handleOpenEditDialog = (preset: Preset) => {
        setDialogMode('edit');
        setSelectedPreset(preset);
        setFormData({
            name: preset.name,
            equipmentType: preset.equipmentType,
            symptomCode: preset.symptomCode,
            repairCode: preset.repairCode,
            replacedPart: preset.replacedPart || '',
            observations: preset.observations || ''
        });
        setIsFormDialogOpen(true);
    };

    const handleOpenDeleteDialog = (preset: Preset) => {
        setSelectedPreset(preset);
        setIsDeleteDialogOpen(true);
    };

    const handleFormInputChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        const { id, value } = e.target;
        setFormData(prev => ({ ...prev, [id]: value }));
    };

    const handleFormSelectChange = (id: string, value: string) => {
        const changes: Partial<FormData> = { [id]: value };
        // Reset codes when equipment type changes
        if (id === 'equipmentType') {
            changes.symptomCode = '';
            changes.repairCode = '';
        }
        setFormData(prev => ({ ...prev, ...changes }));
    };

    const handleSave = async () => {
        if (!formData.name || !formData.symptomCode || !formData.repairCode) {
            toast({ variant: "destructive", title: "Campos obrigatórios", description: "Nome, sintoma e reparo são obrigatórios." });
            return;
        }
        setIsSubmitting(true);
        try {
            if (dialogMode === 'add') {
                await presetService.create(formData as Omit<Preset, 'id'>);
                toast({ title: "Preset criado com sucesso!" });
            } else if (selectedPreset) {
                await presetService.update(selectedPreset.id, formData as Partial<Preset>);
                toast({ title: "Preset atualizado com sucesso!" });
            }
            queryClient.invalidateQueries({ queryKey: ['presets'] });
            setIsFormDialogOpen(false);
        } catch (error) {
            console.error("Error saving preset:", error);
            toast({ variant: "destructive", title: "Erro ao Salvar", description: "Não foi possível salvar o preset." });
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleDelete = async () => {
        if (!selectedPreset) return;
        setIsSubmitting(true);
        try {
            await presetService.remove(selectedPreset.id);
            toast({ title: "Preset excluído com sucesso!" });
            queryClient.invalidateQueries({ queryKey: ['presets'] });
            setIsDeleteDialogOpen(false);
            setSelectedPreset(null);
        } catch (error) {
            console.error("Error deleting preset:", error);
            toast({ variant: "destructive", title: "Erro ao Excluir", description: "Não foi possível excluir o preset." });
        } finally {
            setIsSubmitting(false);
        }
    };
    
    const handleSaveTemplate = async () => {
        if (isMaster && !activeUnidadeId) {
            toast({ variant: "destructive", title: "Selecione uma unidade", description: "Escolha uma unidade no seletor no topo antes de salvar." });
            return;
        }
        setIsSubmitting(true);
        try {
            await configService.setTextTemplate("visitAnnouncement", visitTemplate, unidadeParaConfig);
            toast({ title: "Template salvo com sucesso!" });
            queryClient.invalidateQueries({ queryKey: ['visit-template'] });
        } catch (error) {
            console.error("Error saving text template:", error);
            toast({ variant: "destructive", title: "Erro ao Salvar", description: "Não foi possível salvar o modelo de texto." });
        } finally {
            setIsSubmitting(false);
        }
    };

    const currentSymptomOptions = symptomCodes[formData.equipmentType] || [];
    const currentRepairOptions = repairCodes[formData.equipmentType] || [];
    
    return (
        <>
            <div className="flex flex-col gap-6 p-4 sm:p-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <h1 className="text-2xl font-bold">Gerenciar Presets e Modelos</h1>
                    <Button onClick={handleOpenAddDialog}>
                        <PlusCircle className="mr-2 h-4 w-4" /> Criar Preset de Códigos
                    </Button>
                </div>
                
                <WebhookManagement />

                 <Card>
                    <CardHeader>
                        <CardTitle>Modelos de Texto</CardTitle>
                        <CardDescription>
                            Edite o modelo de texto para o anúncio de visita. Use as variáveis
                            <code className="mx-1 font-mono bg-muted p-1 rounded-sm text-xs">{`{{consumerName}}`}</code>,
                            <code className="mx-1 font-mono bg-muted p-1 rounded-sm text-xs">{`{{serviceOrder}}`}</code> e
                            <code className="mx-1 font-mono bg-muted p-1 rounded-sm text-xs">{`{{city}}`}</code>.
                            Do agendamento da OS: <code className="mx-1 font-mono bg-muted p-1 rounded-sm text-xs">{`{{data}}`}</code>,
                            <code className="mx-1 font-mono bg-muted p-1 rounded-sm text-xs">{`{{turno}}`}</code> (manhã/tarde) e
                            <code className="mx-1 font-mono bg-muted p-1 rounded-sm text-xs">{`{{horario}}`}</code> (ex.: "entre 14h e 15h" — vem da previsão do modo Planejamento, depois de aplicada).
                        </CardDescription>
                    </CardHeader>
                    <CardContent>
                        <Textarea 
                            value={visitTemplate}
                            onChange={(e) => setVisitTemplate(e.target.value)}
                            rows={5}
                            disabled={contextLoading}
                        />
                    </CardContent>
                    <CardFooter>
                        <Button onClick={handleSaveTemplate} disabled={isSubmitting}>
                            <Save className="mr-2 h-4 w-4" /> {isSubmitting ? "Salvando..." : "Salvar Modelo"}
                        </Button>
                    </CardFooter>
                </Card>

                <DisparosKeyCard />

                <ChatwootInboxCard />

                <RouteConfirmationTemplateCard />

                <Card>
                    <CardHeader>
                        <CardTitle className="flex items-center gap-2">
                           <Bookmark /> Presets de Códigos
                        </CardTitle>
                        <CardDescription>Crie, edite e gerencie presets de sintoma/reparo para agilizar o lançamento de OS.</CardDescription>
                    </CardHeader>
                    <CardContent>
                        {contextLoading ? (
                            <ListSkeleton label="Carregando presets" />
                        ) : (
                            <Table>
                                <TableHeader>
                                    <TableRow>
                                        <TableHead>Nome do Preset</TableHead>
                                        <TableHead>Tipo de Equipamento</TableHead>
                                        <TableHead className="text-right w-[220px]">Ações</TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {presets.map((preset) => (
                                        <TableRow key={preset.id}>
                                            <TableCell className="font-medium">{preset.name}</TableCell>
                                            <TableCell>{preset.equipmentType}</TableCell>
                                            <TableCell className="text-right">
                                                <Button variant="outline" size="sm" onClick={() => handleOpenEditDialog(preset)}>
                                                    <Edit className="mr-2 h-4 w-4" /> Editar
                                                </Button>
                                                <Button variant="destructive" size="sm" className="ml-2" onClick={() => handleOpenDeleteDialog(preset)}>
                                                    <Trash2 className="mr-2 h-4 w-4" /> Excluir
                                                </Button>
                                            </TableCell>
                                        </TableRow>
                                    ))}
                                </TableBody>
                            </Table>
                        )}
                    </CardContent>
                </Card>
            </div>

            <Dialog open={isFormDialogOpen} onOpenChange={setIsFormDialogOpen}>
                <DialogContent className="sm:max-w-lg">
                    <DialogHeader>
                        <DialogTitle>{dialogMode === 'add' ? 'Criar Novo Preset' : 'Editar Preset'}</DialogTitle>
                        <DialogDescription>
                            Preencha os detalhes do preset para reutilização rápida.
                        </DialogDescription>
                    </DialogHeader>
                    <div className="grid gap-4 py-4">
                        <div className="space-y-2">
                            <Label htmlFor="name">Nome do Preset</Label>
                            <Input id="name" value={formData.name} onChange={handleFormInputChange} placeholder="Ex: TV não liga" />
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="equipmentType">Tipo de Equipamento</Label>
                            <Select value={formData.equipmentType} onValueChange={(v) => handleFormSelectChange('equipmentType', v as 'TV/AV' | 'DA')}>
                                <SelectTrigger><SelectValue /></SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="TV/AV">TV/AV</SelectItem>
                                    <SelectItem value="DA">DA (Linha Branca)</SelectItem>
                                </SelectContent>
                            </Select>
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="symptomCode">Código de Sintoma</Label>
                            <Select value={formData.symptomCode} onValueChange={(v) => handleFormSelectChange('symptomCode', v)}>
                                <SelectTrigger><SelectValue placeholder="Selecione um sintoma" /></SelectTrigger>
                                <SelectContent>
                                    {currentSymptomOptions.map(c => <SelectItem key={c.code} value={c.code}>{c.code} - {c.description}</SelectItem>)}
                                </SelectContent>
                            </Select>
                        </div>
                         <div className="space-y-2">
                            <Label htmlFor="repairCode">Código de Reparo</Label>
                            <Select value={formData.repairCode} onValueChange={(v) => handleFormSelectChange('repairCode', v)}>
                                <SelectTrigger><SelectValue placeholder="Selecione um reparo" /></SelectTrigger>
                                <SelectContent>
                                    {currentRepairOptions.map(c => <SelectItem key={c.code} value={c.code}>{c.code} - {c.description}</SelectItem>)}
                                </SelectContent>
                            </Select>
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="replacedPart">Peça Trocada (Opcional)</Label>
                            <Input id="replacedPart" value={formData.replacedPart || ''} onChange={handleFormInputChange} placeholder="Peça que geralmente é trocada" />
                        </div>
                         <div className="space-y-2">
                            <Label htmlFor="observations">Observações (Opcional)</Label>
                            <Textarea id="observations" value={formData.observations || ''} onChange={handleFormInputChange} placeholder="Observação padrão para este preset" />
                        </div>
                    </div>
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setIsFormDialogOpen(false)}>Cancelar</Button>
                        <Button onClick={handleSave} disabled={isSubmitting}>
                            {isSubmitting ? 'Salvando...' : 'Salvar'}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            <AlertDialog open={isDeleteDialogOpen} onOpenChange={setIsDeleteDialogOpen}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Você tem certeza?</AlertDialogTitle>
                        <AlertDialogDescription>
                            Esta ação não pode ser desfeita. Isso excluirá permanentemente o preset
                            <span className="font-bold mx-1">{selectedPreset?.name}</span>.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>Cancelar</AlertDialogCancel>
                        <AlertDialogAction
                            onClick={handleDelete}
                            className="bg-destructive hover:bg-destructive/90"
                            disabled={isSubmitting}
                        >
                            {isSubmitting ? 'Excluindo...' : 'Sim, excluir'}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </>
    );
}
