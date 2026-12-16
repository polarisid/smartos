


export type AppUser = {
  uid: string;
  name: string;
  email: string;
  role: 'admin' | 'technician' | 'counter_technician' | 'master' | 'driver';
  // Unidade de negócio do usuário - null só pra 'master' (enxerga todas).
  unidadeId: string | null;
};

export type Unidade = {
  id: string;
  nome: string;
  createdAt: Date;
};

export type Driver = {
  id: string;
  name: string;
  phone: string;
  /** Login (id do usuário) deste motorista, escolhido na tela de Motoristas. Liga as rotas dele ao login. */
  user_id?: string | null;
};

export type VehicleFuelType = 'gasolina' | 'etanol' | 'flex' | 'diesel' | 'gnv' | 'eletrico';
export type VehicleOwnership = 'propria' | 'locada';

export type Vehicle = {
  id: string;
  plate: string;
  model?: string;
  fuelType?: VehicleFuelType;
  /** Consumo de referência (km por litro). */
  avgKml?: number;
  /** Hodômetro atual (km) - avança sozinho quando um registro de km é fechado. */
  currentOdometerKm?: number;
  isActive: boolean;
  notes?: string;
  /** 'propria' = da loja; 'locada' = alugada (os campos rental* descrevem o contrato). */
  ownership: VehicleOwnership;
  rentalCompany?: string;
  /** Hodômetro na retirada do veículo locado - base para medir a franquia de km do contrato. */
  rentalStartOdometerKm?: number;
  /** Franquia de km do contrato inteiro (a partir do hodômetro da retirada). */
  rentalKmLimit?: number;
  /** Data de devolução, YYYY-MM-DD. */
  rentalEndDate?: string;
  /** Consumo de referência com etanol (flex). avgKml vale para gasolina/diesel/GNV. */
  avgKmlEthanol?: number;
  /** Capacidade do tanque, em litros. */
  tankLiters?: number;
  /** Quanto o consumo pode piorar antes de virar ressalva (%). Vazio = 20. */
  kmlTolerancePct?: number;
};

/** Hora (ISO) em que cada foto do abastecimento foi tirada. */
export type FuelPhotoTimes = { painel?: string; painel_depois?: string; cupom?: string };

/** O que a IA leu nas fotos do abastecimento. Campo ausente = não deu para ler. */
export type FuelAiReading = {
  /** Painel antes de abastecer. fuelLevel: marcador de combustível de 0 (vazio) a 1 (cheio). */
  panel?: { isDashboard: boolean; odometerKm?: number; fuelLevel?: number };
  /** Painel depois de abastecer. */
  panelAfter?: { isDashboard: boolean; odometerKm?: number; fuelLevel?: number };
  receipt?: {
    isReceipt: boolean;
    liters?: number;
    totalValue?: number;
    fuelType?: VehicleFuelType;
    /** YYYY-MM-DD */
    date?: string;
    plate?: string;
    /** Chave de acesso / número do cupom: serve para pegar cupom usado duas vezes. */
    documentKey?: string;
    station?: string;
  };
};

/** Um abastecimento (pago no cartão corporativo). */
export type VehicleFuelLog = {
  id: string;
  vehicleId: string;
  driverId?: string;
  /** YYYY-MM-DD */
  fuelDate: string;
  odometerKm: number;
  liters: number;
  totalValue: number;
  fuelType?: VehicleFuelType;
  /** Tanque cheio: só entre dois abastecimentos assim o consumo (km/l) é calculável. */
  fullTank: boolean;
  station?: string;
  /** Rota em que o abastecimento aconteceu. */
  routeId?: string;
  /** Local do abastecimento (GPS do celular no momento do lançamento). */
  latitude?: number;
  longitude?: number;
  /** Precisão do GPS, em metros. */
  locationAccuracyM?: number;
  notes?: string;
  createdByName?: string;
  createdBy?: string;
  /** ISO */
  createdAt?: string;
  /** Fotos no bucket vehicle-fuel-proofs: painel antes de abastecer (hodômetro), painel depois e cupom. */
  panelPath?: string;
  panelAfterPath?: string;
  receiptPath?: string;
  /** Chave da NFC-e/NF-e do cupom: lida no QR Code no celular ou na análise do admin (migration 59). */
  receiptNfce?: { key: string; url?: string };
  /** O cupom já foi analisado (com ou sem nota achada): "sem nota fiscal" = analisado e sem receiptNfce. */
  receiptNfceChecked?: boolean;
  /** Hora em que cada foto foi tirada (a mesma gravada na imagem). */
  photoTimes?: FuelPhotoTimes;
  /** Explicação de quem lançou quando há algo fora da curva. */
  justification?: string;
  aiReading?: FuelAiReading;
  aiCheckedAt?: string;
  panelHash?: string;
  panelAfterHash?: string;
  receiptHash?: string;
  reviewStatus?: 'aprovado' | 'reprovado';
  reviewNote?: string;
  reviewedAt?: string;
  reviewedByName?: string;
  /** Lançamento que precisa das duas fotos (feito por quem não é admin). */
  proofRequired?: boolean;
};

/** Um uso do veículo: hodômetro de saída e de chegada (km rodado = chegada - saída). */
export type VehicleKmLog = {
  id: string;
  vehicleId: string;
  routeId?: string;
  driverId?: string;
  /** Dia do uso, no formato YYYY-MM-DD. */
  logDate: string;
  odometerStart: number;
  /** Ausente enquanto o veículo ainda está em uso. */
  odometerEnd?: number;
  notes?: string;
  /** Nome de quem registrou (lançamento pelo celular ou painel). */
  createdByName?: string;
  /** Quem pegou o veículo (id do usuário; preenchido pelo banco). */
  createdBy?: string;
  /** Momento exato da retirada (ISO). Vem do aparelho: vale a hora em que o motorista pegou, mesmo sem internet. */
  takenAt?: string;
  /** Momento da devolução (ISO). */
  returnedAt?: string;
  /** Observação feita na devolução. */
  returnNotes?: string;
};

export type Technician = {
  id: string;
  name: string;
  phone?: string;
  goal?: number;
};

export const technicians: Technician[] = [
  { id: '1', name: 'João Silva', goal: 5000 },
  { id: '2', name: 'Maria Oliveira', goal: 5500 },
  { id: '3', name: 'Carlos Pereira', goal: 4800 },
  { id: '4', name: 'Ana Costa', goal: 5200 },
];

export type ServiceOrder = {
  id: string;
  technicianId: string;
  serviceOrderNumber: string;
  date: Date;
  equipmentType: 'TV/AV' | 'DA';
  serviceType: 'reparo_samsung' | 'visita_orcamento_samsung' | 'visita_assurant' | 'coleta_eco_rma' | 'instalacao_inicial';
  
  samsungRepairType?: string;
  samsungBudgetApproved?: boolean;
  samsungBudgetValue?: number;

  symptomCode?: string;
  repairCode?: string;
  
  defectFound?: string;
  partsRequested?: string;

  productCollectedOrInstalled?: string;
  collectionType?: 'reparo' | 'rma' | 'eco' | 'descarte';

  replacedPart?: string;
  observations?: string;

  cleaningPerformed?: boolean;
  isFinalized?: boolean;
  pendingReason?: string;
  // Lançamento desconsiderado na rota: continua registrado (relatórios, produção), mas não conta como
  // atendimento da parada (progresso, mapa, previsão, uso de peças).
  ignoreInRoute?: boolean;
};

export type BudgetItem = {
  code: string;
  description: string;
  quantity: number;
  value: number;
}

export type CounterBudget = {
  id: string;
  technicianId: string;
  technicianName: string;
  date: Date;
  
  // Customer info
  customerName: string;
  customerCpf?: string;
  customerPhone: string;
  
  // Product info
  productModel: string;
  productSerial?: string;
  productDefect: string;
  productObservations?: string;
  
  // Budget info
  isWarranty: boolean;
  budgetItems: BudgetItem[];
  totalValue: number;

  // Legacy fields (optional, for compatibility)
  serviceOrderNumber?: string;
  observations?: string;
  value?: number;
}

export type RefusedBudget = {
  id: string;
  technicianId: string;
  technicianName?: string;
  serviceOrderNumber: string;
  reason: string;
  date: Date;
  customerName?: string;
  productModel?: string;
  totalValue?: number;
}


export type InHomeBudget = {
  id: string;
  technicianId?: string; // Made optional
  approvedBy: string; // New field to store the name
  serviceOrderNumber: string;
  observations: string;
  value: number;
  date: Date;
}

export type Return = {
  id: string;
  technicianId: string;
  technicianName?: string;
  originalServiceOrder: string;
  originalReplacedPart: string;
  returnServiceOrder: string;
  returnReplacedPart: string;
  returnDate: Date;
  daysToReturn: number;
  productModel: string;
};

export type Chargeback = {
  id: string;
  technicianId: string;
  technicianName?: string;
  serviceOrderNumber: string;
  value: number;
  reason: string;
  date: Date;
}

export type Preset = {
  id: string;
  name: string;
  equipmentType: 'TV/AV' | 'DA';
  symptomCode: string;
  repairCode: string;
  replacedPart?: string;
  observations?: string;
};

export type Indicator = {
  id: string;
  name: string;
  description: string;
  goalType: 'percentage' | 'text';
  goalValue?: number;
  goalDescription?: string;
  evaluationLogic?: 'above_is_better' | 'below_is_better';
  currentValue?: number;
}

export type IndicatorMetricUnit = 'percent' | 'currency' | 'number' | 'days';
export type IndicatorMetricDirection = 'up' | 'down' | null;

export type IndicatorMetricPoint = {
  period: string; // ex: "2026.01" (mês) ou "2026.29" (semana)
  value: number | null;
};

export type IndicatorMetric = {
  key: string; // estável entre uploads, ex: "ftc__ftc-so"
  section: string; // ex: "FTC", "Velocidade", "Qualidade"
  name: string; // ex: "FTC SO"
  unit: IndicatorMetricUnit;
  meta: number | null;
  direction: IndicatorMetricDirection;
  monthly: IndicatorMetricPoint[];
  weekly: IndicatorMetricPoint[];
};

export type IndicatorReport = {
  id: string;
  fileName?: string;
  partnerName?: string;
  location?: string;
  metrics: IndicatorMetric[];
  uploadedAt: Date;
};

export type TrackedIndicatorMetric = {
  id: string;
  metricKey: string;
  metricName?: string;
  metricSection?: string;
};

export type RoutePart = {
    code: string;
    description: string;
    quantity: number;
    trackingCode?: string;
    /** Rota de entrega: peça não usada que foi dada a outra OS (número da OS de destino). */
    reallocatedTo?: string;
    /** Rota de entrega: peças que esta OS recebeu de outras OS (OS de origem e quantidade). */
    receivedFrom?: Array<{ order: string; quantity: number }>;
}

export type RouteStop = {
    // Rota de entrega: dia (AAAA-MM-DD) em que a OS foi programada para uma rota filha.
    plannedDay?: string;
    // Rota de entrega: posição da OS na ordem otimizada (menor trajeto saindo da base e voltando a ela).
    routeOrder?: number;
    // Rota de entrega dividida entre equipes: número da equipe (1 = Equipe A, 2 = Equipe B...). Ausente = sem equipe.
    team?: number;
    serviceOrder: string;
    ascJobNumber: string;
    consumerName: string;
    city: string;
    neighborhood: string;
    state: string;
    zipCode: string;
    model: string;
    turn: string;
    tat: string;
    requestDate: string;
    firstVisitDate: string;
    ts: string;
    warrantyType: string;
    productType: string;
    statusComment: string;
    parts: RoutePart[];
    replacedPart?: string;
    observations?: string;
    technicianName?: string;
    stopType?: 'padrao' | 'coleta' | 'entrega';
    collectionType?: 'reparo' | 'rma' | 'eco' | 'descarte';
    addressDetails?: string;
    isReallocated?: boolean;
    reallocatedToRouteName?: string;
    // Rota de entrega: "Reabrir OS" grava aqui (data ISO) o momento da reabertura. Atendimentos lançados ANTES dele
    // deixam de contar como Finalizada/Pendência dessa OS na rota de entrega.
    reopenedAt?: string;
    /** Observação livre da equipe sobre a OS na rota de entrega (aparece como ícone verde na lista). */
    deliveryNote?: string;
    /** Rota de entrega: OS finalizada manualmente pela equipe (data ISO), para quando o técnico não lançou o atendimento. Vale até a OS ser reaberta ou lançada de novo. */
    manualFinalizedAt?: string;
    /** 'gspn' = a parada veio da lista de OS abertas do GSPN (nuvem), não da planilha colada. */
    source?: 'gspn';
    zipMismatch?: boolean;
    zipMismatchDetails?: string;
    suggestedCityState?: string;
    confirmedByCall?: boolean;
    confirmedByMessage?: boolean;
    // Estado tri-state da confirmação por mensagem: enviada → confirmada.
    // Mantido em sincronia com confirmedByMessage (true quando 'confirmed').
    messageStatus?: 'sent' | 'confirmed';
    // Preferência salva no mapa: evitar balsa no trecho que SAI desta parada rumo à
    // próxima (ou de volta à base, se for a última) - ver RouteMap.tsx.
    avoidFerryToNext?: boolean;
    // Tempo de atendimento (min) definido à mão para esta parada no modo
    // planejamento; sem ele vale o tempo configurado por tipo de produto.
    estimatedMinutes?: number;
    // Início previsto do atendimento ("HH:mm"), gravado ao aplicar a previsão do
    // modo planejamento; alimenta {{horario}} no anúncio de visita ao cliente.
    etaStart?: string;
}

// Ponto de saída/chegada específico de UMA rota (opcional). Sem ele, a rota
// sai e volta pra base da unidade.
export type RoutePoint = {
    address: string;
    lat: number;
    lng: number;
}

export type Route = {
    id: string;
    name: string;
    stops: RouteStop[];
    createdAt: Date;
    isActive: boolean;
    isCanceled?: boolean;
    isDraft?: boolean;
    plannedDate?: Date;
    departureDate?: Date;
    arrivalDate?: Date;
    routeType?: 'capital' | 'interior';
    licensePlate?: string;
    technicianId?: string;
    technicianName?: string;
    driverId?: string;
    driverName?: string;
    driverPhone?: string;
    fuelAvgKml?: number;
    /** Ponto de saída só desta rota. Ausente = base da unidade. */
    startPoint?: RoutePoint | null;
    /** Ponto de chegada só desta rota. Ausente = base da unidade. */
    endPoint?: RoutePoint | null;
    /** Hora ("HH:mm") em que o técnico sai no 1º dia, usada pelo modo Planejamento. Ausente = início do expediente. */
    departureTime?: string | null;
    /** 'delivery' = rota de entrega (controle de envio de peças/OS, não vai pro técnico); ausente/'normal' = rota comum. */
    kind?: 'normal' | 'delivery';
    /** Rota de entrega de onde esta rota (filha) foi criada. */
    parentRouteId?: string;
    /** Rota de ida e volta no mesmo dia (volta à base todo dia, sem dormir fora) - modo Planejamento. */
    dailyReturn?: boolean;
    /** Carimbo da última alteração (ISO, como veio do banco) - usado pra detectar edição simultânea. */
    updatedAt?: string;
}

export type ChecklistField = {
  id: string;
  name: string;
  type: 'text' | 'checkbox' | 'signature';
  page: number;
  x: number;
  y: number;
  width?: number;
  height?: number;
  variableKey?: string;
}

export type ChecklistTemplate = {
  id: string;
  name: string;
  pdfUrl: string;
  fields: ChecklistField[];
  type?: 'counter' | 'field';
  category?: string;
}

// Fotos do produto podem ter chaves próprias ("produto_<nome>"), definidas por linha de produto na configuração do admin.
export type TechnicalReportPhotoCategory = 'produto_frontal' | 'produto_traseira' | 'produto_serial' | 'defeito' | 'pos_reparo' | (string & {});

export type TechnicalReportPhoto = {
  category: TechnicalReportPhotoCategory;
  /** Nome da foto do produto como estava na configuração quando foi tirada (ex.: "Foto do cabo"). */
  label?: string;
  url: string;
  path: string;
  order: number;
};

export type TechnicalReportType = 'reparo' | 'visita' | 'rma' | 'coleta';

export type TechnicalReport = {
  id: string;
  serviceOrderNumber: string;
  reportType?: TechnicalReportType;
  technicianId?: string;
  technicianName?: string;
  consumerName?: string;
  productModel?: string;
  serialNumber?: string;
  /** Troca RMA: modelo e série do kit novo (quando houver); productModel/serialNumber são do produto antigo. */
  newProductModel?: string;
  newSerialNumber?: string;
  photos: TechnicalReportPhoto[];
  repairDescription?: string;
  observations?: string;
  responsibleName?: string;
  responsibleSignature?: string;
  clientSignature?: string;
  aiScore?: number;
  aiScoreFeedback?: string;
  checklistTemplateId?: string;
  createdAt: Date;
  updatedAt: Date;
};


export type TravelCostParams = {
  costPerKm: number;     // R$/km rodado (combustível + desgaste)
  fixedFee: number;      // R$ taxa fixa por visita
  costPerHour: number;   // R$/h de deslocamento (mão de obra); 0 = ignora
  tollFlat: number;      // R$ pedágio estimado por visita; 0 = ignora
  roundTrip: boolean;    // considera ida e volta (dobra distância e tempo)
  marginPct: number;     // % de margem aplicada sobre o custo
  minFee: number;        // R$ piso da taxa; 0 = sem piso
};

export type PartCostParams = {
  marginPct: number;         // % de margem padrão aplicada sobre o valor de custo da peça
  laborCostPerHour: number;  // R$/hora de mão de obra para a troca; 0 = ignora
};

// Dados do centro de reparo pré-configurados, usados no cabeçalho do PDF de
// orçamento (template padrão Samsung) - evita digitar isso toda vez.
export type RepairCenterInfo = {
  name: string;
  address: string;
  phone: string;
};


const today = new Date();
export const serviceOrders: ServiceOrder[] = [
  // João Silva (id: '1')
  { id: 'os01', technicianId: '1', serviceOrderNumber: 'OS-001', date: new Date(), equipmentType: 'TV/AV', serviceType: 'reparo_samsung', samsungRepairType: 'LP' },
  { id: 'os02', technicianId: '1', serviceOrderNumber: 'OS-002', date: new Date(new Date().setDate(today.getDate() - 3)), equipmentType: 'DA', serviceType: 'visita_assurant', defectFound: 'Compressor não liga', partsRequested: '1x Compressor Modelo Z' },
  { id: 'os03', technicianId: '1', serviceOrderNumber: 'OS-003', date: new Date(new Date().setDate(today.getDate() - 10)), equipmentType: 'TV/AV', serviceType: 'visita_orcamento_samsung', samsungBudgetApproved: true, samsungBudgetValue: 250.00 },
  { id: 'os04', technicianId: '1', serviceOrderNumber: 'OS-004', date: new Date(new Date().setMonth(today.getMonth() - 1)), equipmentType: 'DA', serviceType: 'reparo_samsung' },

  // Maria Oliveira (id: '2')
  { id: 'os05', technicianId: '2', serviceOrderNumber: 'OS-005', date: new Date(new Date().setDate(today.getDate() - 1)), equipmentType: 'DA', serviceType: 'reparo_samsung' },
  { id: 'os06', technicianId: '2', serviceOrderNumber: 'OS-006', date: new Date(new Date().setDate(today.getDate() - 15)), equipmentType: 'TV/AV', serviceType: 'visita_assurant', defectFound: 'Tela com manchas', partsRequested: 'N/A' },
  { id: 'os07', technicianId: '2', serviceOrderNumber: 'OS-007', date: new Date(new Date().setMonth(today.getMonth() - 2)), equipmentType: 'TV/AV', serviceType: 'reparo_samsung' },
  { id: 'os12', technicianId: '2', serviceOrderNumber: 'OS-012', date: new Date(), equipmentType: 'TV/AV', serviceType: 'visita_orcamento_samsung', samsungBudgetApproved: true, samsungBudgetValue: 480.50 },


  // Carlos Pereira (id: '3')
  { id: 'os08', technicianId: '3', serviceOrderNumber: 'OS-008', date: new Date(new Date().setDate(today.getDate() - 5)), equipmentType: 'TV/AV', serviceType: 'reparo_samsung' },
  { id: 'os09', technicianId: '3', serviceOrderNumber: 'OS-009', date: new Date(new Date().setDate(today.getDate() - 6)), equipmentType: 'DA', serviceType: 'visita_assurant', defectFound: 'Vazamento de água', partsRequested: '1x Mangueira de Drenagem' },

  // Ana Costa (id: '4')
  { id: 'os10', technicianId: '4', serviceOrderNumber: 'OS-010', date: new Date(new Date().setFullYear(today.getFullYear() - 1)), equipmentType: 'TV/AV', serviceType: 'reparo_samsung' },
  { id: 'os11', technicianId: '4', serviceOrderNumber: 'OS-011', date: new Date(new Date().setDate(today.getDate() - 20)), equipmentType: 'DA', serviceType: 'visita_orcamento_samsung', samsungBudgetApproved: false },
];

export type CodeItem = { code: string; description: string; };
export type CodeCategory = { "TV/AV": CodeItem[]; "DA": CodeItem[]; };

export const symptomCodes = {
  'TV/AV': [
    { code: 'S01', description: 'Não liga' },
    { code: 'S02', description: 'Imagem com listras' },
    { code: 'S03', description: 'Sem som' },
    { code: 'S04', description: 'Reiniciando' },
  ],
  'DA': [
    { code: 'D01', description: 'Não gela (Refrigerador)' },
    { code: 'D02', description: 'Não aquece (Microondas)' },
    { code: 'D03', description: 'Não centrifuga (Lavadora)' },
    { code: 'D04', description: 'Vazamento de água' },
  ]
};

export const repairCodes = {
  'TV/AV': [
    { code: 'R01', description: 'Troca da fonte de alimentação' },
    { code: 'R02', description: 'Reparo na placa principal' },
    { code: 'R03', description: 'Troca dos alto-falantes' },
    { code: 'R04', description: 'Atualização de software' },
  ],
  'DA': [
    { code: 'R01', description: 'Carga de gás refrigerante' },
    { code: 'R02', description: 'Troca do magnetron' },
    { code: 'R03', description: 'Troca da placa de potência' },
    { code: 'R04', description: 'Troca da bomba de drenagem' },
  ]
};

export type TriageChatMessage = {
  id: string;
  role: 'user' | 'model';
  content: string;
  imageUrl?: string;
  createdAt: Date;
};

export type TriageSession = {
  id: string; // The session ID (can be used in public URL)
  serviceOrderNumber: string;
  productModel: string;
  productLine?: string;
  status: 'em_andamento' | 'concluido';
  createdAt: Date;
  updatedAt: Date;
  messages: TriageChatMessage[];
  finalDiagnosis?: string;
  suggestedParts?: string[];
  symptomsReported?: string[];
  isCorrected?: boolean;
  correctedDiagnosis?: string;
  correctedParts?: string[];
};

export type KnowledgeDocument = {
  id: string;
  title: string;
  content: string;
  productLine?: string;
  productFamily: string; // e.g. "TV", "Refrigerador", or specific model
  createdAt: Date;
};
