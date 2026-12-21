"use client";

import React, { useState, useEffect } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Trash2, ChevronDown, ChevronRight, Plus } from 'lucide-react';
import { LogicRule, RuleAction } from './builder-context';
import { RemediationSection } from './remediation-section';
import { EscalationSection } from './escalation-section';
import {
    getSelectableRuleActions,
    getStepActionType,
    getDefaultActionFields,
} from '@/lib/workflow-actions';

function RolesTagsInput({
    value,
    placeholder,
    onChange,
}: {
    value: string[];
    placeholder?: string;
    onChange: (roles: string[]) => void;
}) {
    const [text, setText] = useState(() => value.join(', '));
    const joined = value.join(', ');

    useEffect(() => {
        const currentParsed = text
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
            .join(', ');
        if (currentParsed !== joined) {
            setText(joined);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [joined]);

    return (
        <Input
            className="text-xs h-7"
            placeholder={placeholder || 'Valores separados por coma'}
            value={text}
            onChange={(e) => {
                const next = e.target.value;
                setText(next);
                onChange(
                    next
                        .split(',')
                        .map((s) => s.trim())
                        .filter(Boolean)
                );
            }}
        />
    );
}

interface LogicRuleCardProps {
    rule: LogicRule;
    onUpdate: (updates: Partial<LogicRule>) => void;
    onDelete: () => void;
}

export function LogicRuleCard({ rule, onUpdate, onDelete }: LogicRuleCardProps) {
    const [expanded, setExpanded] = useState(true);

    return (
        <Card className="mb-3">
            <CardHeader className="p-3 cursor-pointer" onClick={() => setExpanded(!expanded)}>
                <div className="flex items-center justify-between">
                    <CardTitle className="text-sm flex items-center gap-2">
                        {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                        {rule.name ? rule.name : `Regla: ${rule.condition || 'Nueva Regla'}`}
                    </CardTitle>
                    <Button
                        variant="ghost"
                        size="icon"
                        onClick={(e) => { e.stopPropagation(); onDelete(); }}
                        className="h-6 w-6"
                    >
                        <Trash2 className="h-3 w-3" />
                    </Button>
                </div>
            </CardHeader>

            {expanded && (
                <CardContent className="p-3 pt-0 space-y-3">
                    {/* Rule Name */}
                    <div className="space-y-2">
                        <Label className="text-xs">Nombre de la Regla (Opcional)</Label>
                        <Input
                            placeholder="Ej. Regla de Temperatura"
                            value={rule.name || ""}
                            onChange={(e) => onUpdate({ name: e.target.value })}
                            className="text-sm font-medium"
                        />
                    </div>

                    {/* Condition Builder */}
                    <div className="space-y-2">
                        <Label className="text-xs">Condición</Label>
                        <Input
                            placeholder="Ej. value > 5"
                            value={rule.condition}
                            onChange={(e) => onUpdate({ condition: e.target.value })}
                            className="text-sm"
                        />
                        <p className="text-xs text-muted-foreground">
                            Usa &quot;value&quot; para referenciar el valor del campo (ej. value &gt; 5, value == false)
                        </p>
                    </div>

                    {/* Severity */}
                    <div className="space-y-2">
                        <Label className="text-xs">Severidad</Label>
                        <Select value={rule.severity} onValueChange={(v) => onUpdate({ severity: v as LogicRule['severity'] })}>
                            <SelectTrigger className="text-sm">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value="PASS">✅ Aprobado</SelectItem>
                                <SelectItem value="WARNING">⚠️ Advertencia</SelectItem>
                                <SelectItem value="HIGH">🔶 Alta</SelectItem>
                                <SelectItem value="CRITICAL">🔴 Crítica</SelectItem>
                            </SelectContent>
                        </Select>
                    </div>

                    {/* Message */}
                    <div className="space-y-2">
                        <Label className="text-xs">Mensaje</Label>
                        <Input
                            placeholder="La temperatura excede el límite seguro"
                            value={rule.message}
                            onChange={(e) => onUpdate({ message: e.target.value })}
                            className="text-sm"
                        />
                    </div>

                    {/* Remediation Protocol */}
                    <RemediationSection
                        remediation={rule.remediationProtocol}
                        onUpdate={(remediation) => onUpdate({ remediationProtocol: remediation })}
                    />

                    {/* Escalation Chain */}
                    <EscalationSection
                        escalationChain={rule.escalationChain || []}
                        onUpdate={(chain) => onUpdate({ escalationChain: chain })}
                    />

                    {/* Automated Actions */}
                    <div className="border-t pt-3 space-y-2">
                        <div className="flex items-center justify-between">
                            <Label className="text-xs font-semibold">Acciones Automáticas</Label>
                            <Button
                                size="sm"
                                variant="outline"
                                onClick={() => {
                                    const newAction: RuleAction = {
                                        type: 'AUTO_REMINDER',
                                        delay: 30,
                                        message: ''
                                    };
                                    onUpdate({ actions: [...(rule.actions || []), newAction] });
                                }}
                                className="h-6 text-xs"
                            >
                                <Plus className="h-3 w-3 mr-1" />
                                Agregar Acción
                            </Button>
                        </div>

                        {rule.actions && rule.actions.length > 0 && (
                            <div className="space-y-2 pl-2">
                                {rule.actions.map((rawAction, idx) => {
                                    const action: RuleAction =
                                        typeof rawAction === 'string'
                                            ? { type: rawAction }
                                            : rawAction;
                                    const actionDef = getStepActionType(
                                        action.type === 'NOTIFY' ? 'SEND_NOTIFICATION' : action.type
                                    );
                                    const selectableActions = getSelectableRuleActions();
                                    const isUnsupported = !actionDef || !actionDef.supportedInRuntime;
                                    const updateActionAt = (patch: Partial<RuleAction>) => {
                                        const newActions = rule.actions!.map((item, i) => {
                                            const obj: RuleAction =
                                                typeof item === 'string' ? { type: item } : item;
                                            return i === idx ? { ...obj, ...patch } : item;
                                        });
                                        const rulePatch: Partial<LogicRule> = { actions: newActions };
                                        if ('complianceServiceType' in patch && patch.complianceServiceType) {
                                            rulePatch.complianceServiceType = patch.complianceServiceType;
                                        }
                                        if ('notifyRoles' in patch && Array.isArray(patch.notifyRoles)) {
                                            rulePatch.notifyRoles = patch.notifyRoles;
                                        }
                                        onUpdate(rulePatch);
                                    };
                                    return (
                                        <div key={idx} className="border rounded p-2 space-y-2 bg-muted/20">
                                            <div className="flex items-center justify-between gap-2">
                                                <div className="flex items-center gap-1.5 min-w-0">
                                                    <span className="text-xs font-medium truncate">
                                                        {actionDef?.label || action.type}
                                                    </span>
                                                    {isUnsupported && (
                                                        <Badge variant="outline" className="text-[10px] shrink-0 text-muted-foreground">
                                                            Sin ejecución automática aún
                                                        </Badge>
                                                    )}
                                                </div>
                                                <Button
                                                    size="sm"
                                                    variant="ghost"
                                                    onClick={() => {
                                                        const newActions = rule.actions!.filter((_, i) => i !== idx);
                                                        onUpdate({ actions: newActions });
                                                    }}
                                                    className="h-5 w-5 p-0 shrink-0"
                                                >
                                                    <Trash2 className="h-3 w-3" />
                                                </Button>
                                            </div>
                                            <Select
                                                value={action.type}
                                                onValueChange={(v) => {
                                                    const defaults = getDefaultActionFields(v);
                                                    const newActions = [...rule.actions!];
                                                    newActions[idx] = { type: v, ...defaults } as RuleAction;
                                                    const rulePatch: Partial<LogicRule> = { actions: newActions };
                                                    if (v === 'SCHEDULE_COMPLIANCE_SERVICE' && defaults.complianceServiceType) {
                                                        rulePatch.complianceServiceType = String(defaults.complianceServiceType);
                                                    }
                                                    onUpdate(rulePatch);
                                                }}
                                            >
                                                <SelectTrigger className="text-xs h-7">
                                                    <SelectValue />
                                                </SelectTrigger>
                                                <SelectContent>
                                                    {selectableActions.map(at => (
                                                        <SelectItem key={at.type} value={at.type}>
                                                            {at.label}
                                                        </SelectItem>
                                                    ))}
                                                    {isUnsupported && (
                                                        <SelectItem value={action.type} disabled>
                                                            {actionDef?.label || action.type} (Sin ejecución automática aún)
                                                        </SelectItem>
                                                    )}
                                                </SelectContent>
                                            </Select>
                                            {actionDef && actionDef.fields.map(field => (
                                                <div key={field.name} className="space-y-1">
                                                    <Label className="text-xs">
                                                        {field.label}
                                                        {field.required && <span className="text-destructive ml-0.5">*</span>}
                                                    </Label>
                                                    {field.type === 'text' && (
                                                        <Input
                                                            className="text-xs h-7"
                                                            placeholder={field.placeholder}
                                                            value={(() => {
                                                                const v = (action as unknown as Record<string, unknown>)[field.name];
                                                                if (Array.isArray(v)) return v.join(', ');
                                                                return typeof v === 'string' ? v : '';
                                                            })()}
                                                            onChange={(e) => updateActionAt({ [field.name]: e.target.value })}
                                                        />
                                                    )}
                                                    {field.type === 'tags' && (
                                                        <RolesTagsInput
                                                            placeholder={field.placeholder}
                                                            value={(() => {
                                                                const v =
                                                                    (action as unknown as Record<string, unknown>)[field.name] ??
                                                                    (field.name === 'notifyRoles' ? rule.notifyRoles : undefined);
                                                                if (Array.isArray(v)) return v.map(String);
                                                                if (typeof v === 'string') {
                                                                    return v.split(',').map((s) => s.trim()).filter(Boolean);
                                                                }
                                                                return [];
                                                            })()}
                                                            onChange={(parsed) => updateActionAt({ [field.name]: parsed })}
                                                        />
                                                    )}
                                                    {field.type === 'number' && (
                                                        <Input
                                                            type="number"
                                                            className="text-xs h-7"
                                                            value={
                                                                ((action as unknown as Record<string, unknown>)[field.name] as number | string | undefined) ??
                                                                field.defaultValue ??
                                                                ''
                                                            }
                                                            onChange={(e) => updateActionAt({ [field.name]: parseInt(e.target.value, 10) })}
                                                        />
                                                    )}
                                                    {field.type === 'multiline' && (
                                                        <Textarea
                                                            className="text-xs min-h-[50px]"
                                                            placeholder={field.placeholder}
                                                            value={String((action as unknown as Record<string, unknown>)[field.name] || '')}
                                                            onChange={(e) => updateActionAt({ [field.name]: e.target.value })}
                                                        />
                                                    )}
                                                    {field.type === 'select' && field.options && (
                                                        <Select
                                                            value={String(
                                                                (action as unknown as Record<string, unknown>)[field.name] ||
                                                                (field.name === 'complianceServiceType' ? rule.complianceServiceType : undefined) ||
                                                                field.defaultValue ||
                                                                ''
                                                            )}
                                                            onValueChange={(v) => updateActionAt({ [field.name]: v })}
                                                        >
                                                            <SelectTrigger className="text-xs h-7">
                                                                <SelectValue />
                                                            </SelectTrigger>
                                                            <SelectContent>
                                                                {field.options.map(opt => (
                                                                    <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
                                                                ))}
                                                            </SelectContent>
                                                        </Select>
                                                    )}
                                                </div>
                                            ))}
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                </CardContent>
            )}
        </Card>
    );
}
