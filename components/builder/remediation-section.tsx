"use client";

import React, { useState } from 'react';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ChevronDown, ChevronRight, Plus, Trash2 } from 'lucide-react';
import {
    RemediationProtocol,
    RemediationStep,
    RemediationStepVerification,
    RemediationVerificationType,
} from './builder-context';

interface RemediationSectionProps {
    remediation?: RemediationProtocol;
    onUpdate: (remediation?: RemediationProtocol) => void;
}

const VERIFICATION_TYPE_OPTIONS: { value: RemediationVerificationType; label: string }[] = [
    { value: 'manual', label: 'Confirmación manual (texto)' },
    { value: 'ai_photo_verification', label: 'Verificación fotográfica con IA' },
    { value: 'value_comparison', label: 'Comparación de valor' },
    { value: 'external_service', label: 'Servicio externo de cumplimiento' },
];

const COMPARISON_OPERATORS: { value: NonNullable<RemediationStepVerification['operator']>; label: string }[] = [
    { value: '<=', label: 'Menor o igual (<=)' },
    { value: '<', label: 'Menor que (<)' },
    { value: '>=', label: 'Mayor o igual (>=)' },
    { value: '>', label: 'Mayor que (>)' },
    { value: '==', label: 'Igual a (==)' },
];

const COMPLIANCE_SERVICE_OPTIONS = [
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
];

function getStepVerificationType(step: RemediationStep): RemediationVerificationType {
    if (step.type === 'external_service' || step.verification?.type === 'external_service') {
        return 'external_service';
    }
    const vType = step.verification?.type;
    if (vType === 'ai_photo_verification' || vType === 'value_comparison' || vType === 'manual') {
        return vType;
    }
    return 'manual';
}

export function RemediationSection({ remediation, onUpdate }: RemediationSectionProps) {
    const [expanded, setExpanded] = useState(false);

    const handleToggle = (enabled: boolean) => {
        if (enabled) {
            onUpdate({
                enabled: true,
                type: 'GUIDED_SELF_FIX',
                maxAttempts: 2,
                timeoutMinutes: 20,
                steps: []
            });
            setExpanded(true);
        } else {
            onUpdate(undefined);
        }
    };

    const addStep = () => {
        if (!remediation) return;
        const newStep: RemediationStep = {
            instruction: '',
            waitSeconds: 0,
            verification: { type: 'manual' },
        };
        onUpdate({
            ...remediation,
            steps: [...remediation.steps, newStep]
        });
    };

    const updateStep = (index: number, updates: Partial<RemediationStep>) => {
        if (!remediation) return;
        const newSteps = [...remediation.steps];
        newSteps[index] = { ...newSteps[index], ...updates };
        onUpdate({ ...remediation, steps: newSteps });
    };

    const updateVerification = (
        index: number,
        nextType: RemediationVerificationType,
        patch?: Partial<RemediationStepVerification>
    ) => {
        if (!remediation) return;
        const current = remediation.steps[index];
        const baseVerification: RemediationStepVerification = {
            type: nextType,
            ...(current.verification?.type === nextType ? current.verification : {}),
            ...patch,
        };

        if (nextType === 'external_service') {
            const serviceType =
                baseVerification.complianceServiceType ||
                current.complianceServiceType ||
                'FUMIGATION';
            baseVerification.complianceServiceType = serviceType;
            updateStep(index, {
                type: 'external_service',
                complianceServiceType: serviceType,
                verification: baseVerification,
            });
            return;
        }

        if (nextType === 'value_comparison' && !baseVerification.operator) {
            baseVerification.operator = '<=';
        }

        updateStep(index, {
            type: undefined,
            complianceServiceType: undefined,
            verification: baseVerification,
        });
    };

    const removeStep = (index: number) => {
        if (!remediation) return;
        onUpdate({
            ...remediation,
            steps: remediation.steps.filter((_, i) => i !== index)
        });
    };

    return (
        <div className="border-t pt-3 space-y-2">
            <div className="flex items-center justify-between">
                <Label className="text-xs font-semibold">Protocolo de Remedio</Label>
                <Switch
                    checked={remediation?.enabled || false}
                    onCheckedChange={handleToggle}
                />
            </div>

            {remediation?.enabled && (
                <div className="space-y-3 pl-2">
                    <div
                        className="flex items-center gap-2 cursor-pointer text-xs font-medium"
                        onClick={() => setExpanded(!expanded)}
                    >
                        {expanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                        Configurar Remedio ({remediation.steps.length} {remediation.steps.length === 1 ? 'paso' : 'pasos'})
                    </div>

                    {expanded && (
                        <div className="space-y-3">
                            <div className="grid grid-cols-2 gap-2">
                                <div className="space-y-1">
                                    <Label className="text-xs">Máx. Intentos</Label>
                                    <Input
                                        type="number"
                                        min={1}
                                        value={remediation.maxAttempts}
                                        onChange={(e) =>
                                            onUpdate({
                                                ...remediation,
                                                maxAttempts: Math.max(1, parseInt(e.target.value, 10) || 1),
                                            })
                                        }
                                        className="text-xs h-7"
                                    />
                                </div>
                                <div className="space-y-1">
                                    <Label className="text-xs">Tiempo límite (min)</Label>
                                    <Input
                                        type="number"
                                        min={0}
                                        value={remediation.timeoutMinutes}
                                        onChange={(e) =>
                                            onUpdate({
                                                ...remediation,
                                                timeoutMinutes: Math.max(0, parseInt(e.target.value, 10) || 0),
                                            })
                                        }
                                        className="text-xs h-7"
                                    />
                                </div>
                            </div>

                            {/* Remediation Steps */}
                            <div className="space-y-2">
                                <div className="flex items-center justify-between">
                                    <Label className="text-xs">Pasos</Label>
                                    <Button size="sm" variant="outline" onClick={addStep} className="h-6 text-xs">
                                        <Plus className="h-3 w-3 mr-1" />
                                        Agregar Paso
                                    </Button>
                                </div>

                                {remediation.steps.map((step, idx) => {
                                    const vType = getStepVerificationType(step);
                                    const verification = step.verification;

                                    return (
                                        <div key={idx} className="border rounded p-2 space-y-2 bg-muted/20">
                                            <div className="flex items-center justify-between">
                                                <span className="text-xs font-medium">Paso {idx + 1}</span>
                                                <Button
                                                    size="sm"
                                                    variant="ghost"
                                                    onClick={() => removeStep(idx)}
                                                    className="h-5 w-5 p-0"
                                                >
                                                    <Trash2 className="h-3 w-3" />
                                                </Button>
                                            </div>

                                            <div className="space-y-1">
                                                <Label className="text-xs">Instrucción</Label>
                                                <Textarea
                                                    placeholder="Instrucción para el empleado..."
                                                    value={step.instruction}
                                                    onChange={(e) => updateStep(idx, { instruction: e.target.value })}
                                                    className="text-xs min-h-[56px]"
                                                />
                                            </div>

                                            <div className="grid grid-cols-2 gap-2">
                                                <div className="space-y-1">
                                                    <Label className="text-xs">Espera (segundos)</Label>
                                                    <Input
                                                        type="number"
                                                        min={0}
                                                        placeholder="0"
                                                        value={step.waitSeconds ?? 0}
                                                        onChange={(e) =>
                                                            updateStep(idx, {
                                                                waitSeconds: Math.max(0, parseInt(e.target.value, 10) || 0),
                                                            })
                                                        }
                                                        className="text-xs h-7"
                                                    />
                                                </div>
                                                <div className="space-y-1">
                                                    <Label className="text-xs">Verificación</Label>
                                                    <Select
                                                        value={vType}
                                                        onValueChange={(next) =>
                                                            updateVerification(idx, next as RemediationVerificationType)
                                                        }
                                                    >
                                                        <SelectTrigger className="text-xs h-7">
                                                            <SelectValue />
                                                        </SelectTrigger>
                                                        <SelectContent>
                                                            {VERIFICATION_TYPE_OPTIONS.map((opt) => (
                                                                <SelectItem key={opt.value} value={opt.value} className="text-xs">
                                                                    {opt.label}
                                                                </SelectItem>
                                                            ))}
                                                        </SelectContent>
                                                    </Select>
                                                </div>
                                            </div>

                                            {vType === 'ai_photo_verification' && (
                                                <div className="space-y-2 border-t pt-2">
                                                    <div className="space-y-1">
                                                        <Label className="text-xs">Prompt de verificación IA</Label>
                                                        <Textarea
                                                            placeholder="Ej. Verifica que la superficie esté limpia y sin residuos"
                                                            value={verification?.prompt || ''}
                                                            onChange={(e) =>
                                                                updateVerification(idx, 'ai_photo_verification', {
                                                                    prompt: e.target.value,
                                                                })
                                                            }
                                                            className="text-xs min-h-[50px]"
                                                        />
                                                    </div>
                                                    <div className="space-y-1">
                                                        <Label className="text-xs">Condición objetivo (opcional)</Label>
                                                        <Input
                                                            placeholder="Ej. ai_result.passed == true"
                                                            value={verification?.targetCondition || ''}
                                                            onChange={(e) =>
                                                                updateVerification(idx, 'ai_photo_verification', {
                                                                    targetCondition: e.target.value,
                                                                })
                                                            }
                                                            className="text-xs h-7"
                                                        />
                                                    </div>
                                                </div>
                                            )}

                                            {vType === 'value_comparison' && (
                                                <div className="grid grid-cols-2 gap-2 border-t pt-2">
                                                    <div className="space-y-1">
                                                        <Label className="text-xs">Operador</Label>
                                                        <Select
                                                            value={verification?.operator || '<='}
                                                            onValueChange={(op) =>
                                                                updateVerification(idx, 'value_comparison', {
                                                                    operator: op as RemediationStepVerification['operator'],
                                                                })
                                                            }
                                                        >
                                                            <SelectTrigger className="text-xs h-7">
                                                                <SelectValue />
                                                            </SelectTrigger>
                                                            <SelectContent>
                                                                {COMPARISON_OPERATORS.map((opt) => (
                                                                    <SelectItem key={opt.value} value={opt.value} className="text-xs">
                                                                        {opt.label}
                                                                    </SelectItem>
                                                                ))}
                                                            </SelectContent>
                                                        </Select>
                                                    </div>
                                                    <div className="space-y-1">
                                                        <Label className="text-xs">Valor objetivo</Label>
                                                        <Input
                                                            placeholder="Ej. 4"
                                                            value={verification?.target ?? ''}
                                                            onChange={(e) => {
                                                                const raw = e.target.value;
                                                                const parsed = raw.trim() !== '' && Number.isFinite(Number(raw))
                                                                    ? Number(raw)
                                                                    : raw;
                                                                updateVerification(idx, 'value_comparison', {
                                                                    target: parsed,
                                                                });
                                                            }}
                                                            className="text-xs h-7"
                                                        />
                                                    </div>
                                                </div>
                                            )}

                                            {vType === 'external_service' && (
                                                <div className="space-y-1 border-t pt-2">
                                                    <Label className="text-xs">Tipo de servicio de cumplimiento</Label>
                                                    <Select
                                                        value={
                                                            verification?.complianceServiceType ||
                                                            step.complianceServiceType ||
                                                            'FUMIGATION'
                                                        }
                                                        onValueChange={(serviceType) =>
                                                            updateVerification(idx, 'external_service', {
                                                                complianceServiceType: serviceType,
                                                            })
                                                        }
                                                    >
                                                        <SelectTrigger className="text-xs h-7">
                                                            <SelectValue />
                                                        </SelectTrigger>
                                                        <SelectContent>
                                                            {COMPLIANCE_SERVICE_OPTIONS.map((opt) => (
                                                                <SelectItem key={opt.value} value={opt.value} className="text-xs">
                                                                    {opt.label}
                                                                </SelectItem>
                                                            ))}
                                                        </SelectContent>
                                                    </Select>
                                                </div>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
