"use client";

import React, { useState } from 'react';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ChevronDown, ChevronRight, Plus, Trash2 } from 'lucide-react';
import { EscalationStep } from './builder-context';
import { SUPPORTED_ESCALATION_CHANNELS } from '@/lib/workflow-actions';

interface EscalationSectionProps {
    escalationChain: EscalationStep[];
    onUpdate: (chain: EscalationStep[]) => void;
}

const ROLES = ['EMPLEADO', 'GERENTE', 'OWNER', 'SUPERVISOR'];
const TRIGGER_CONDITIONS = [
    { value: 'immediate', label: 'Inmediato' },
    { value: 'remediation_failed', label: 'Remediación fallida' },
    { value: 'no_response', label: 'Sin respuesta' },
    { value: 'no_technician_response', label: 'Sin respuesta técnica' }
];

export function EscalationSection({ escalationChain, onUpdate }: EscalationSectionProps) {
    const [expanded, setExpanded] = useState(false);

    const addLevel = () => {
        if (escalationChain.length >= 3) return; // Max 3 levels

        const newLevel: EscalationStep = {
            level: escalationChain.length + 1,
            triggerAfterMinutes: 0,
            triggerCondition: 'immediate',
            notifyRoles: [],
            channel: 'whatsapp',
            message: '',
            includeData: {}
        };

        onUpdate([...escalationChain, newLevel]);
        setExpanded(true);
    };

    const updateLevel = (index: number, updates: Partial<EscalationStep>) => {
        const newChain = [...escalationChain];
        newChain[index] = { ...newChain[index], ...updates };
        onUpdate(newChain);
    };

    const removeLevel = (index: number) => {
        const newChain = escalationChain.filter((_, i) => i !== index);
        // Re-number levels
        newChain.forEach((level, idx) => {
            level.level = idx + 1;
        });
        onUpdate(newChain);
    };

    const toggleRole = (levelIndex: number, role: string) => {
        const level = escalationChain[levelIndex];
        const roles = level.notifyRoles.includes(role)
            ? level.notifyRoles.filter(r => r !== role)
            : [...level.notifyRoles, role];
        updateLevel(levelIndex, { notifyRoles: roles });
    };

    return (
        <div className="border-t pt-3 space-y-2">
            <div className="flex items-center justify-between">
                <div
                    className="flex items-center gap-2 cursor-pointer"
                    onClick={() => setExpanded(!expanded)}
                >
                    {expanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                    <Label className="text-xs font-semibold cursor-pointer">
                        Cadena de Escalación ({escalationChain.length}/3)
                    </Label>
                </div>
                {escalationChain.length < 3 && (
                    <Button
                        size="sm"
                        variant="outline"
                        onClick={addLevel}
                        className="h-6 text-xs"
                    >
                        <Plus className="h-3 w-3 mr-1" />
                        Agregar Nivel
                    </Button>
                )}
            </div>

            {expanded && escalationChain.length > 0 && (
                <div className="space-y-2 pl-2">
                    {escalationChain.map((level, idx) => {
                        const isChannelSupported = SUPPORTED_ESCALATION_CHANNELS.some(
                            (ch) => ch.value === level.channel
                        );

                        return (
                            <div key={idx} className="border rounded p-2 space-y-2 bg-muted/20">
                                <div className="flex items-center justify-between">
                                    <span className="text-xs font-semibold">Nivel {level.level}</span>
                                    <Button
                                        size="sm"
                                        variant="ghost"
                                        onClick={() => removeLevel(idx)}
                                        className="h-5 w-5 p-0"
                                    >
                                        <Trash2 className="h-3 w-3" />
                                    </Button>
                                </div>

                                <div className="grid grid-cols-2 gap-2">
                                    <div className="space-y-1">
                                        <Label className="text-xs">Disparar después (min)</Label>
                                        <Input
                                            type="number"
                                            min={0}
                                            value={level.triggerAfterMinutes}
                                            onChange={(e) =>
                                                updateLevel(idx, {
                                                    triggerAfterMinutes: Math.max(0, parseInt(e.target.value, 10) || 0),
                                                })
                                            }
                                            className="text-xs h-7"
                                        />
                                    </div>
                                    <div className="space-y-1">
                                        <Label className="text-xs">Condición de Disparo</Label>
                                        <Select
                                            value={level.triggerCondition}
                                            onValueChange={(v) => updateLevel(idx, { triggerCondition: v })}
                                        >
                                            <SelectTrigger className="text-xs h-7">
                                                <SelectValue />
                                            </SelectTrigger>
                                            <SelectContent>
                                                {TRIGGER_CONDITIONS.map(cond => (
                                                    <SelectItem key={cond.value} value={cond.value} className="text-xs">
                                                        {cond.label}
                                                    </SelectItem>
                                                ))}
                                            </SelectContent>
                                        </Select>
                                    </div>
                                </div>

                                <div className="space-y-1">
                                    <Label className="text-xs">Notificar a Roles</Label>
                                    <div className="flex flex-wrap gap-1">
                                        {ROLES.map(role => (
                                            <button
                                                key={role}
                                                type="button"
                                                onClick={() => toggleRole(idx, role)}
                                                className={`text-xs px-2 py-1 rounded border ${level.notifyRoles.includes(role)
                                                    ? 'bg-primary text-primary-foreground'
                                                    : 'bg-background'
                                                    }`}
                                            >
                                                {role}
                                            </button>
                                        ))}
                                    </div>
                                </div>

                                <div className="space-y-1">
                                    <div className="flex items-center justify-between gap-2">
                                        <Label className="text-xs">Canal</Label>
                                        {!isChannelSupported && level.channel && (
                                            <Badge variant="outline" className="text-[10px] text-muted-foreground">
                                                Sin ejecución automática aún
                                            </Badge>
                                        )}
                                    </div>
                                    <Select
                                        value={level.channel}
                                        onValueChange={(v) => updateLevel(idx, { channel: v })}
                                    >
                                        <SelectTrigger className="text-xs h-7">
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                            {SUPPORTED_ESCALATION_CHANNELS.map(ch => (
                                                <SelectItem key={ch.value} value={ch.value} className="text-xs">
                                                    {ch.label}
                                                </SelectItem>
                                            ))}
                                            {!isChannelSupported && level.channel && (
                                                <SelectItem value={level.channel} disabled className="text-xs">
                                                    {level.channel} (Sin ejecución automática aún)
                                                </SelectItem>
                                            )}
                                        </SelectContent>
                                    </Select>
                                </div>

                                <div className="space-y-1">
                                    <Label className="text-xs">Mensaje</Label>
                                    <Input
                                        placeholder="Mensaje de alerta..."
                                        value={level.message}
                                        onChange={(e) => updateLevel(idx, { message: e.target.value })}
                                        className="text-xs h-7"
                                    />
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
