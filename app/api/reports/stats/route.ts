import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { workflowInstances, workflowAssignments, workflowTemplates, users, branches } from '@/lib/db/schema';
import { eq, desc, and, gte, sql, inArray } from 'drizzle-orm';
import { subDays, startOfDay, format } from 'date-fns';
import { withTenantAuth } from '@/lib/api/with-auth';
import { assertBranchOfCompany, resolveBranchScope } from '@/lib/branch-scope';

function formatRelativeMinutes(minutes: number): string {
  const abs = Math.abs(Math.round(minutes));
  if (abs < 60) return `${abs}m`;
  const hours = Math.floor(abs / 60);
  const rem = abs % 60;
  if (hours < 24) return rem > 0 ? `${hours}h ${rem}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  return `${days}d`;
}

export const GET = withTenantAuth(async (request: NextRequest, { auth }) => {
  const companyId = auth.tenantId;
  const searchParams = request.nextUrl.searchParams;
  const rawBranchId = searchParams.get('branchId');
  const requestedBranchId = rawBranchId && rawBranchId !== 'all' ? rawBranchId : null;
  const parsedDays = parseInt(searchParams.get('days') || '7', 10);
  const days = Number.isFinite(parsedDays) ? Math.min(365, Math.max(1, parsedDays)) : 7;
  const startDate = startOfDay(subDays(new Date(), days));

  const scope = resolveBranchScope(auth.user.role, auth.user.branchId, requestedBranchId);
  if (scope.kind === 'NONE') {
    return NextResponse.json({
      completionRate: [],
      activeWorkflows: [],
      employeeLeaderboard: [],
    });
  }

  if (scope.kind === 'BRANCH') {
    await assertBranchOfCompany(companyId, scope.branchId);
  }

  const branchCondition =
    scope.kind === 'BRANCH'
      ? eq(workflowInstances.branchId, scope.branchId)
      : inArray(
          workflowInstances.branchId,
          db.select({ id: branches.id }).from(branches).where(eq(branches.companyId, companyId)),
        );

  // Completion rate trend (last N days): denominator includes ALL instances created in period,
  // not just COMPLETED ones, so the chart reflects real completion vs pending/overdue/failed.
  const completionTrend = await db
    .select({
      date: sql<string>`DATE(${workflowInstances.createdAt})`,
      total: sql<number>`cast(count(*) as integer)`,
      completed: sql<number>`cast(count(*) filter (where ${workflowInstances.status} = 'COMPLETED') as integer)`,
    })
    .from(workflowInstances)
    .where(and(gte(workflowInstances.createdAt, startDate), branchCondition))
    .groupBy(sql`DATE(${workflowInstances.createdAt})`)
    .orderBy(sql`DATE(${workflowInstances.createdAt})`);

  const completionRate = completionTrend.map(t => ({
    date: format(new Date(`${t.date}T00:00:00`), 'MMM dd'),
    rate: t.total > 0 ? Math.round((t.completed / t.total) * 100) : 0,
    total: Number(t.total),
    completed: Number(t.completed),
  }));

  // Active & overdue workflows (limit 15)
  const activeWorkflows = await db
    .select({
      id: workflowInstances.id,
      title: workflowTemplates.name,
      status: workflowInstances.status,
      score: workflowInstances.score,
      branchName: branches.name,
      assigneeName: users.name,
      assigneeId: workflowInstances.assigneeId,
      createdAt: workflowInstances.createdAt,
      updatedAt: workflowInstances.updatedAt,
      dueDate: workflowInstances.dueDate,
    })
    .from(workflowInstances)
    .innerJoin(branches, and(eq(workflowInstances.branchId, branches.id), eq(branches.companyId, companyId)))
    .leftJoin(workflowTemplates, eq(workflowInstances.workflowTemplateId, sql`cast(${workflowTemplates.id} as text)`))
    .leftJoin(users, eq(workflowInstances.assigneeId, users.id))
    .where(
      and(
        sql`${workflowInstances.status} IN ('IN_PROGRESS', 'PENDING', 'OVERDUE')`,
        branchCondition,
      ),
    )
    .orderBy(desc(workflowInstances.createdAt))
    .limit(15);

  // Employee leaderboard (top 5 by completed assignments in period)
  const leaderboardConditions = [
    eq(workflowAssignments.status, 'COMPLETED'),
    gte(workflowAssignments.completedAt, startDate),
    eq(users.companyId, companyId),
    branchCondition,
  ];

  const leaderboard = await db
    .select({
      userId: workflowAssignments.assignedTo,
      userName: users.name,
      completed: sql<number>`cast(count(*) as integer)`,
      avgScore: sql<number>`COALESCE(AVG(${workflowInstances.score}), 0)`,
    })
    .from(workflowAssignments)
    .innerJoin(workflowInstances, eq(workflowAssignments.instanceId, workflowInstances.id))
    .innerJoin(users, eq(workflowAssignments.assignedTo, users.id))
    .where(and(...leaderboardConditions))
    .groupBy(workflowAssignments.assignedTo, users.name)
    .orderBy(sql`count(*) DESC`)
    .limit(5);

  const employeeLeaderboard = leaderboard.map(e => ({
    name: e.userName || 'Sin nombre',
    email: '',
    completed: Number(e.completed),
    score: Math.round(Number(e.avgScore)),
  }));

  const nowMs = Date.now();
  return NextResponse.json({
    completionRate,
    activeWorkflows: activeWorkflows.map(w => {
      const dueDiffMin = w.dueDate ? (w.dueDate.getTime() - nowMs) / 60000 : null;
      const isOverdue = w.status === 'OVERDUE' || (dueDiffMin !== null && dueDiffMin < 0);
      return {
        id: w.id,
        title: w.title || 'Sin título',
        templateName: w.title || 'Sin título',
        branchName: w.branchName || null,
        assigneeName: w.assigneeName || 'Sin asignar',
        status: isOverdue ? 'OVERDUE' : w.status,
        score: w.score !== null && w.score !== undefined ? Number(w.score) : null,
        createdAt: w.createdAt ? w.createdAt.toISOString() : null,
        updatedAt: w.updatedAt ? w.updatedAt.toISOString() : w.createdAt ? w.createdAt.toISOString() : null,
        timeElapsed: w.createdAt ? formatRelativeMinutes((nowMs - w.createdAt.getTime()) / 60000) : '0m',
        dueIn:
          dueDiffMin === null
            ? ''
            : dueDiffMin < 0
              ? `Vencido hace ${formatRelativeMinutes(dueDiffMin)}`
              : formatRelativeMinutes(dueDiffMin),
      };
    }),
    employeeLeaderboard,
  });
});
