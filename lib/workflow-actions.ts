export interface ActionField {
  name: string;
  label: string;
  type: 'text' | 'number' | 'select' | 'boolean' | 'tags' | 'multiline';
  required?: boolean;
  placeholder?: string;
  options?: { value: string; label: string }[];
  defaultValue?: unknown;
}

export interface CompletionActionType {
  type: string;
  label: string;
  group: ActionGroup;
  description?: string;
  /** True solo cuando existe un handler real probado en `WorkflowActionRunner`. */
  supportedInRuntime: boolean;
  fields: ActionField[];
}

export interface StepActionType {
  type: string;
  label: string;
  description?: string;
  /** True solo cuando existe un handler real probado en `IncidentEngine`. */
  supportedInRuntime: boolean;
  /**
   * True cuando también tiene handler en `StepActionRunner` (acciones a nivel de paso).
   * Acciones exclusivas de reglas/incidentes (ej. `BLOCK_WORKFLOW_COMPLETION`, `ESCALATE`)
   * declaran `false` para no ofrecerse en "Acciones del Paso".
   */
  supportedInStepRunner?: boolean;
  fields: ActionField[];
}

export const SUPPORTED_NOTIFICATION_CHANNELS = [
  { value: 'whatsapp', label: 'WhatsApp' },
  { value: 'email', label: 'Email' },
  { value: 'in-app', label: 'In-App' },
] as const;

export const SUPPORTED_ESCALATION_CHANNELS = [
  { value: 'whatsapp', label: 'WhatsApp' },
  { value: 'email', label: 'Correo' },
  { value: 'in-app', label: 'In-App' },
] as const;

export type ActionGroup =
  | 'notifications'
  | 'reports'
  | 'inventory'
  | 'maintenance'
  | 'employees'
  | 'branch'
  | 'legal'
  | 'flow'
  | 'claims';

export const ACTION_GROUP_LABELS: Record<ActionGroup, string> = {
  notifications: 'Notificaciones',
  reports: 'Reportes',
  inventory: 'Inventario',
  maintenance: 'Mantenimiento',
  employees: 'Empleados',
  branch: 'Sucursal',
  legal: 'Registros Legales',
  flow: 'Flujo',
  claims: 'Reclamos',
};

export const COMPLETION_ACTION_TYPES: CompletionActionType[] = [
  // Notificaciones
  {
    type: 'SEND_NOTIFICATION',
    label: 'Enviar Notificación',
    group: 'notifications',
    description: 'Envía una notificación por WhatsApp, email o In-App',
    supportedInRuntime: true,
    fields: [
      { name: 'target', label: 'Roles Destino', type: 'tags', required: true, placeholder: 'GERENTE, OWNER, RH' },
      {
        name: 'channel',
        label: 'Canal',
        type: 'select',
        required: true,
        defaultValue: 'whatsapp',
        options: [...SUPPORTED_NOTIFICATION_CHANNELS],
      },
      { name: 'message', label: 'Mensaje', type: 'multiline', required: true, placeholder: 'Mensaje de notificación...' },
      { name: 'condition', label: 'Condición (opcional)', type: 'text', placeholder: 'Ej. issues_found, severity=CRITICAL' },
    ],
  },
  // Reportes (pendientes de servicio dedicado — ocultos en selector de nuevas acciones)
  {
    type: 'GENERATE_PDF_REPORT',
    label: 'Generar Reporte PDF',
    group: 'reports',
    description: 'Genera un reporte en PDF con los datos del flujo',
    supportedInRuntime: false,
    fields: [
      { name: 'template', label: 'Plantilla', type: 'text', placeholder: 'default' },
      { name: 'includePhotos', label: 'Incluir Fotos', type: 'boolean', defaultValue: true },
      { name: 'sendTo', label: 'Enviar a (roles)', type: 'tags', placeholder: 'GERENTE, OWNER' },
    ],
  },
  {
    type: 'GENERATE_ANONYMOUS_REPORT',
    label: 'Generar Reporte Anónimo',
    group: 'reports',
    description: 'Genera un reporte anónimo (NOM-035)',
    supportedInRuntime: false,
    fields: [
      { name: 'condition', label: 'Condición', type: 'text', placeholder: 'always' },
      { name: 'message', label: 'Mensaje', type: 'multiline' },
    ],
  },
  {
    type: 'GENERATE_DISCREPANCY_REPORT',
    label: 'Generar Reporte de Discrepancias',
    group: 'reports',
    description: 'Genera un reporte de discrepancias de inventario',
    supportedInRuntime: false,
    fields: [],
  },
  // Inventario
  {
    type: 'UPDATE_INVENTORY',
    label: 'Actualizar Inventario',
    group: 'inventory',
    description: 'Actualiza los registros de inventario',
    supportedInRuntime: true,
    fields: [
      { name: 'condition', label: 'Condición', type: 'text', placeholder: 'always' },
      { name: 'message', label: 'Mensaje', type: 'multiline' },
    ],
  },
  {
    type: 'UPDATE_TEMPERATURE_LOG',
    label: 'Actualizar Registro de Temperatura',
    group: 'inventory',
    description: 'Actualiza el log de temperaturas',
    supportedInRuntime: false,
    fields: [
      { name: 'message', label: 'Mensaje', type: 'multiline' },
    ],
  },
  {
    type: 'UPDATE_FUMIGATION_LOG',
    label: 'Actualizar Registro de Fumigación',
    group: 'inventory',
    description: 'Actualiza el log de fumigación',
    supportedInRuntime: false,
    fields: [
      { name: 'message', label: 'Mensaje', type: 'multiline' },
    ],
  },
  // Mantenimiento
  {
    type: 'CREATE_MAINTENANCE_TICKET',
    label: 'Crear Ticket de Mantenimiento',
    group: 'maintenance',
    description: 'Crea un ticket de mantenimiento',
    supportedInRuntime: true,
    fields: [
      {
        name: 'priority',
        label: 'Prioridad',
        type: 'select',
        defaultValue: 'MEDIUM',
        options: [
          { value: 'LOW', label: 'Baja' },
          { value: 'MEDIUM', label: 'Media' },
          { value: 'HIGH', label: 'Alta' },
          { value: 'URGENT', label: 'Urgente' },
        ],
      },
      {
        name: 'assignTo',
        label: 'Asignar a',
        type: 'select',
        options: [
          { value: 'GERENTE', label: 'Gerente' },
          { value: 'TECHNICAL_SERVICE', label: 'Servicio Técnico' },
          { value: 'CHEF', label: 'Chef' },
          { value: 'OWNER', label: 'Dueño' },
        ],
      },
      { name: 'condition', label: 'Condición', type: 'text', placeholder: 'issues_found' },
      { name: 'message', label: 'Descripción', type: 'multiline' },
    ],
  },
  {
    type: 'UPDATE_MAINTENANCE_SCHEDULE',
    label: 'Actualizar Programa de Mantenimiento',
    group: 'maintenance',
    description: 'Actualiza el calendario de mantenimiento',
    supportedInRuntime: false,
    fields: [
      { name: 'message', label: 'Mensaje', type: 'multiline' },
    ],
  },
  // Empleados
  {
    type: 'UPDATE_EMPLOYEE_STATUS',
    label: 'Actualizar Estatus Empleado',
    group: 'employees',
    description: 'Registra el estatus verificado del colaborador en auditoría',
    supportedInRuntime: true,
    fields: [
      { name: 'status', label: 'Estatus', type: 'text', required: true, placeholder: 'VERIFIED, ACTIVE, SUSPENDED' },
      { name: 'validFor', label: 'Válido por (min)', type: 'number', defaultValue: 480 },
      { name: 'condition', label: 'Condición (opcional)', type: 'text', placeholder: 'always' },
    ],
  },
  {
    type: 'UPDATE_WORK_SHIFT',
    label: 'Actualizar Turno',
    group: 'employees',
    description: 'Actualiza la asignación de turno',
    supportedInRuntime: false,
    fields: [
      { name: 'message', label: 'Mensaje', type: 'multiline' },
    ],
  },
  {
    type: 'CALCULATE_HOURS',
    label: 'Calcular Horas Trabajadas',
    group: 'employees',
    description: 'Calcula las horas trabajadas',
    supportedInRuntime: false,
    fields: [
      { name: 'message', label: 'Mensaje', type: 'multiline' },
    ],
  },
  {
    type: 'CREATE_EMPLOYEE_RECORD',
    label: 'Crear Registro de Empleado',
    group: 'employees',
    description: 'Crea un expediente de empleado',
    supportedInRuntime: false,
    fields: [],
  },
  {
    type: 'ACTIVATE_SYSTEM_ACCESS',
    label: 'Activar Acceso a Sistema',
    group: 'employees',
    description: 'Activa accesos del empleado',
    supportedInRuntime: false,
    fields: [],
  },
  {
    type: 'CALCULATE_SCORE',
    label: 'Calcular Puntaje',
    group: 'employees',
    description: 'Calcula puntaje de evaluación',
    supportedInRuntime: false,
    fields: [
      { name: 'message', label: 'Mensaje', type: 'multiline' },
    ],
  },
  // Sucursal
  {
    type: 'UPDATE_BRANCH_STATUS',
    label: 'Actualizar Estatus Sucursal',
    group: 'branch',
    description: 'Registra el estatus operativo de apertura/cierre de sucursal',
    supportedInRuntime: true,
    fields: [
      {
        name: 'status',
        label: 'Estatus',
        type: 'select',
        required: true,
        defaultValue: 'OPEN',
        options: [
          { value: 'OPEN', label: 'Abierto' },
          { value: 'CLOSED', label: 'Cerrado' },
        ],
      },
      { name: 'condition', label: 'Condición (opcional)', type: 'text', placeholder: 'always' },
    ],
  },
  {
    type: 'RECONCILE_AGGREGATOR_SETTLEMENTS',
    label: 'Conciliar Liquidaciones de Plataformas',
    group: 'branch',
    description: 'Registra y concilia la liquidación semanal de plataformas contra cortes POS',
    supportedInRuntime: true,
    fields: [],
  },
  {
    type: 'SYNC_ACCOUNTING',
    label: 'Sincronizar Contabilidad',
    group: 'branch',
    description: 'Sincroniza datos con el sistema contable',
    supportedInRuntime: false,
    fields: [
      { name: 'message', label: 'Descripción', type: 'multiline' },
    ],
  },
  // Registros Legales
  {
    type: 'CREATE_INCIDENT_RECORD',
    label: 'Crear Registro de Incidente',
    group: 'legal',
    description: 'Registra un incidente oficial al cerrar el flujo',
    supportedInRuntime: true,
    fields: [
      {
        name: 'priority',
        label: 'Severidad',
        type: 'select',
        defaultValue: 'MEDIUM',
        options: [
          { value: 'LOW', label: 'Advertencia' },
          { value: 'MEDIUM', label: 'Media' },
          { value: 'HIGH', label: 'Alta' },
          { value: 'CRITICAL', label: 'Crítica' },
        ],
      },
      { name: 'condition', label: 'Condición (opcional)', type: 'text', placeholder: 'issues_found' },
      { name: 'message', label: 'Descripción', type: 'multiline', placeholder: 'Detalle del incidente...' },
    ],
  },
  {
    type: 'CREATE_REMEDIATION_PLAN',
    label: 'Crear Plan de Remediación / Acción',
    group: 'legal',
    description: 'Genera un plan de acción correctivo NOM-035 / NOM-251',
    supportedInRuntime: true,
    fields: [
      { name: 'condition', label: 'Condición', type: 'text', placeholder: 'failed_critical, issues_found, always' },
      { name: 'message', label: 'Descripción', type: 'multiline', placeholder: 'Hallazgo o motivo del plan...' },
    ],
  },
  {
    type: 'CREATE_COFEPRIS_REPORT',
    label: 'Generar Reporte COFEPRIS',
    group: 'legal',
    description: 'Genera reporte para COFEPRIS',
    supportedInRuntime: false,
    fields: [],
  },
  {
    type: 'CREATE_STPS_REPORT',
    label: 'Generar Reporte STPS',
    group: 'legal',
    description: 'Genera reporte para STPS',
    supportedInRuntime: false,
    fields: [],
  },
  {
    type: 'REGISTER_ACCESS_DB',
    label: 'Registrar en Base de Accesos',
    group: 'legal',
    description: 'Registra el evento en la base de accesos',
    supportedInRuntime: false,
    fields: [
      { name: 'message', label: 'Mensaje', type: 'multiline' },
    ],
  },
  // Flujo
  {
    type: 'TRIGGER_NEXT_WORKFLOW',
    label: 'Activar Siguiente Flujo',
    group: 'flow',
    description: 'Dispara otro flujo de trabajo de forma inmediata o diferida',
    supportedInRuntime: true,
    fields: [
      { name: 'workflowId', label: 'ID del Flujo', type: 'text', required: true, placeholder: 'tpl-siguiente-workflow' },
      { name: 'delay', label: 'Demora (segundos)', type: 'number', defaultValue: 0 },
      { name: 'condition', label: 'Condición (opcional)', type: 'text', placeholder: 'always' },
    ],
  },
  // Reclamos
  {
    type: 'CREATE_CLAIM',
    label: 'Crear Reclamo',
    group: 'claims',
    description: 'Crea un reclamo a proveedor',
    supportedInRuntime: true,
    fields: [
      { name: 'condition', label: 'Condición', type: 'text', placeholder: 'rejected' },
      { name: 'message', label: 'Descripción', type: 'multiline' },
    ],
  },
];

export function getCompletionActionType(type: string): CompletionActionType | undefined {
  return COMPLETION_ACTION_TYPES.find((a) => a.type === type);
}

export function getSelectableCompletionActions(): CompletionActionType[] {
  return COMPLETION_ACTION_TYPES.filter((a) => a.supportedInRuntime);
}

export function getCompletionActionsByGroup(group: ActionGroup): CompletionActionType[] {
  return COMPLETION_ACTION_TYPES.filter((a) => a.group === group);
}

export const STEP_ACTION_TYPES: StepActionType[] = [
  {
    type: 'AUTO_REMINDER',
    label: 'Recordatorio Automático',
    description: 'Envía un recordatorio durable después de un tiempo',
    supportedInRuntime: true,
    supportedInStepRunner: true,
    fields: [
      { name: 'delay', label: 'Demora (segundos)', type: 'number', defaultValue: 30 },
      { name: 'message', label: 'Mensaje', type: 'multiline', placeholder: 'Mensaje del recordatorio...' },
    ],
  },
  {
    type: 'CREATE_MAINTENANCE_TICKET',
    label: 'Crear Ticket de Mantenimiento',
    description: 'Crea un ticket de mantenimiento correctivo',
    supportedInRuntime: true,
    supportedInStepRunner: true,
    fields: [
      {
        name: 'priority',
        label: 'Prioridad',
        type: 'select',
        defaultValue: 'MEDIUM',
        options: [
          { value: 'LOW', label: 'Baja' },
          { value: 'MEDIUM', label: 'Media' },
          { value: 'HIGH', label: 'Alta' },
          { value: 'URGENT', label: 'Urgente' },
        ],
      },
      {
        name: 'assignTo',
        label: 'Asignar a',
        type: 'select',
        options: [
          { value: 'GERENTE', label: 'Gerente' },
          { value: 'TECHNICAL_SERVICE', label: 'Servicio Técnico' },
          { value: 'CHEF', label: 'Chef' },
          { value: 'OWNER', label: 'Dueño' },
        ],
      },
      { name: 'message', label: 'Descripción', type: 'multiline', placeholder: 'Detalle de la falla...' },
    ],
  },
  {
    type: 'BLOCK_WORKFLOW_COMPLETION',
    label: 'Bloquear Finalización',
    description: 'Impide que el flujo continúe hasta que se resuelva',
    supportedInRuntime: true,
    supportedInStepRunner: false,
    fields: [],
  },
  {
    type: 'SEND_HOME_PROTOCOL',
    label: 'Enviar Protocolo a Casa',
    description: 'Envía al empleado a casa (incumplimiento higiene)',
    supportedInRuntime: true,
    supportedInStepRunner: true,
    fields: [
      { name: 'message', label: 'Mensaje', type: 'multiline', placeholder: 'Instrucciones para el empleado...' },
    ],
  },
  {
    type: 'CREATE_PURCHASE_ORDER',
    label: 'Crear Orden de Compra',
    description: 'Genera una orden de compra para reposición',
    supportedInRuntime: false,
    supportedInStepRunner: false,
    fields: [
      { name: 'item', label: 'Artículo', type: 'text', placeholder: 'Nombre del artículo...' },
      { name: 'quantity', label: 'Cantidad', type: 'number', defaultValue: 1 },
    ],
  },
  {
    type: 'ESCALATE',
    label: 'Escalar a Nivel Superior',
    description: 'Escala el incidente a roles superiores',
    supportedInRuntime: true,
    supportedInStepRunner: false,
    fields: [
      { name: 'message', label: 'Mensaje', type: 'multiline', placeholder: 'Razón de escalación...' },
    ],
  },
  {
    type: 'AUTO_REJECT',
    label: 'Rechazar Automáticamente',
    description: 'Rechaza el ítem o solicitud automáticamente',
    supportedInRuntime: true,
    supportedInStepRunner: true,
    fields: [
      { name: 'message', label: 'Motivo', type: 'multiline', placeholder: 'Motivo del rechazo...' },
    ],
  },
  {
    type: 'SEND_NOTIFICATION',
    label: 'Enviar Notificación',
    description: 'Envía una notificación a un rol específico',
    supportedInRuntime: true,
    supportedInStepRunner: true,
    fields: [
      { name: 'target', label: 'Rol Destino', type: 'text', required: true, placeholder: 'GERENTE, OWNER, RH' },
      {
        name: 'channel',
        label: 'Canal',
        type: 'select',
        defaultValue: 'whatsapp',
        options: [...SUPPORTED_NOTIFICATION_CHANNELS],
      },
      { name: 'message', label: 'Mensaje', type: 'multiline', placeholder: 'Mensaje de notificación...' },
    ],
  },
  {
    type: 'LOG_RETARD',
    label: 'Registrar Retardo',
    description: 'Registra un retardo en el sistema',
    supportedInRuntime: true,
    supportedInStepRunner: true,
    fields: [
      { name: 'message', label: 'Nota', type: 'multiline' },
    ],
  },
  {
    type: 'LOG_ABSENCE',
    label: 'Registrar Ausencia',
    description: 'Registra una ausencia en el sistema',
    supportedInRuntime: true,
    supportedInStepRunner: true,
    fields: [
      { name: 'message', label: 'Nota', type: 'multiline' },
    ],
  },
  {
    type: 'LOG_VIOLATION',
    label: 'Registrar Violación',
    description: 'Registra una violación a la normativa',
    supportedInRuntime: true,
    supportedInStepRunner: true,
    fields: [
      { name: 'message', label: 'Nota', type: 'multiline' },
    ],
  },
  {
    type: 'GENERATE_ACTION_PLAN',
    label: 'Generar Plan de Acción',
    description: 'Genera un plan de acción correctivo',
    supportedInRuntime: true,
    supportedInStepRunner: false,
    fields: [
      { name: 'message', label: 'Descripción', type: 'multiline' },
    ],
  },
  {
    type: 'SCHEDULE_COMPLIANCE_SERVICE',
    label: 'Agendar Servicio de Cumplimiento',
    description: 'Agenda un servicio externo de cumplimiento',
    supportedInRuntime: true,
    supportedInStepRunner: false,
    fields: [
      {
        name: 'complianceServiceType',
        label: 'Tipo de Servicio',
        type: 'select',
        required: true,
        defaultValue: 'FUMIGATION',
        options: [
          { value: 'FUMIGATION', label: 'Fumigación' },
          { value: 'PEST_CONTROL', label: 'Control de Plagas' },
          { value: 'FIRE_SYSTEM_CHECK', label: 'Sistema Contra Incendios' },
          { value: 'GAS_INSPECTION', label: 'Inspección de Gas' },
          { value: 'ELECTRICAL_INSPECTION', label: 'Inspección Eléctrica' },
          { value: 'WATER_QUALITY', label: 'Calidad del Agua' },
          { value: 'AIR_QUALITY', label: 'Calidad del Aire' },
          { value: 'HYGIENE_AUDIT', label: 'Auditoría de Higiene' },
          { value: 'SAFETY_INSPECTION', label: 'Inspección de Seguridad' },
          { value: 'OTHER', label: 'Otro Servicio' },
        ],
      },
      { name: 'message', label: 'Nota', type: 'multiline' },
    ],
  },
  {
    type: 'REQUIRE_REMEDIATION',
    label: 'Requerir Remedición',
    description: 'Requiere un paso de remediación guiada',
    supportedInRuntime: true,
    supportedInStepRunner: false,
    fields: [
      { name: 'message', label: 'Instrucciones', type: 'multiline', placeholder: 'Instrucciones para remediar...' },
    ],
  },
  {
    type: 'NOTIFY_RH',
    label: 'Notificar a RH',
    description: 'Envía una notificación al departamento de RH',
    supportedInRuntime: true,
    supportedInStepRunner: true,
    fields: [
      { name: 'notifyRoles', label: 'Roles a Notificar', type: 'tags', placeholder: 'ADMIN, GERENTE, RH' },
      { name: 'message', label: 'Mensaje', type: 'multiline' },
    ],
  },
  {
    type: 'NOTIFY_RH_ANONYMOUS',
    label: 'Notificar a RH (Anónimo)',
    description: 'Notificación anónima a RH (NOM-035)',
    supportedInRuntime: true,
    supportedInStepRunner: true,
    fields: [
      { name: 'notifyRoles', label: 'Roles a Notificar', type: 'tags', placeholder: 'ADMIN, OWNER' },
      { name: 'message', label: 'Mensaje', type: 'multiline' },
    ],
  },
  {
    type: 'CREATE_COFEPRIS_REPORT',
    label: 'Generar Reporte COFEPRIS',
    description: 'Genera un reporte para COFEPRIS',
    supportedInRuntime: false,
    supportedInStepRunner: false,
    fields: [],
  },
  {
    type: 'CREATE_STPS_REPORT',
    label: 'Generar Reporte STPS',
    description: 'Genera un reporte para STPS',
    supportedInRuntime: false,
    supportedInStepRunner: false,
    fields: [],
  },
];

export function getStepActionType(type: string): StepActionType | undefined {
  return STEP_ACTION_TYPES.find((a) => a.type === type);
}

export function getSelectableRuleActions(): StepActionType[] {
  return STEP_ACTION_TYPES.filter((a) => a.supportedInRuntime);
}

export function getSelectableStepActions(): StepActionType[] {
  return STEP_ACTION_TYPES.filter(
    (a) => a.supportedInRuntime && a.supportedInStepRunner !== false
  );
}

export function getDefaultActionFields(type: string): Record<string, unknown> {
  const def = getCompletionActionType(type) || getStepActionType(type);
  if (!def) return {};
  const defaults: Record<string, unknown> = {};
  for (const field of def.fields) {
    if (field.defaultValue !== undefined) {
      defaults[field.name] = field.defaultValue;
    }
  }
  return defaults;
}
