import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { branches, workflowInstances, workflowAssignments, users, inventoryMovements } from '@/lib/db/schema';
import { eq, and, gte, lte, sql, inArray } from 'drizzle-orm';
import { subDays, startOfDay, endOfDay, format } from 'date-fns';
import { withTenantAuth } from '@/lib/api/with-auth';
import { assertBranchOfCompany, resolveBranchScope } from '@/lib/branch-scope';

export const GET = withTenantAuth(async (request: NextRequest, { auth }) => {
  const companyId = auth.tenantId;
  const searchParams = request.nextUrl.searchParams;
  const rawBranchId = searchParams.get('branchId');
  const requestedBranchId = rawBranchId && rawBranchId !== 'all' ? rawBranchId : null;

  const scope = resolveBranchScope(auth.user.role, auth.user.branchId, requestedBranchId);
  if (scope.kind === 'NONE') {
    return NextResponse.json({
      activeWorkflows: [],
      completionRate: [],
      employeeLeaderboard: [],
      inventoryActivityToday: [],
    });
  }

  if (scope.kind === 'BRANCH') {
    await assertBranchOfCompany(companyId, scope.branchId);
  }

  const companyBranchesSubquery = db
    .select({ id: branches.id })
    .from(branches)
    .where(eq(branches.companyId, companyId));

  const workflowBranchCondition =
    scope.kind === 'BRANCH'
      ? eq(workflowInstances.branchId, scope.branchId)
      : inArray(workflowInstances.branchId, companyBranchesSubquery);

  const inventoryBranchCondition =
    scope.kind === 'BRANCH'
      ? eq(inventoryMovements.branchId, scope.branchId)
      : inArray(inventoryMovements.branchId, companyBranchesSubquery);

  // 1. Active workflows by status
  const statusResult = await db
    .select({
      status: workflowInstances.status,
      count: sql<number>`cast(count(*) as integer)`,
    })
    .from(workflowInstances)
    .where(workflowBranchCondition)
    .groupBy(workflowInstances.status);

  const activeWorkflows = statusResult.map(s => ({
    status: s.status,
    count: Number(s.count),
  }));

  // 2. Completion rate trend (last 7 days)
  const sevenDaysAgo = startOfDay(subDays(new Date(), 7));
  const completionTrend = await db
    .select({
      date: sql<string>`DATE(${workflowInstances.createdAt})`,
      total: sql<number>`cast(count(*) as integer)`,
      completed: sql<number>`cast(count(*) filter (where ${workflowInstances.status} = 'COMPLETED') as integer)`,
    })
    .from(workflowInstances)
    .where(and(gte(workflowInstances.createdAt, sevenDaysAgo), workflowBranchCondition))
    .groupBy(sql`DATE(${workflowInstances.createdAt})`)
    .orderBy(sql`DATE(${workflowInstances.createdAt})`);

  const completionRate = completionTrend.map(t => ({
    date: format(new Date(`${t.date}T00:00:00`), 'MMM dd'),
    rate: t.total > 0 ? Math.round((t.completed / t.total) * 100) : 0,
  }));

  // 3. Employee leaderboard (top 5 by completed assignments last 30 days)
  const thirtyDaysAgo = startOfDay(subDays(new Date(), 30));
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
    .where(
      and(
        eq(workflowAssignments.status, 'COMPLETED'),
        gte(workflowAssignments.completedAt, thirtyDaysAgo),
        eq(users.companyId, companyId),
        workflowBranchCondition,
      ),
    )
    .groupBy(workflowAssignments.assignedTo, users.name)
    .orderBy(sql`count(*) DESC`)
    .limit(5);

  const employeeLeaderboard = leaderboard.map(e => ({
    name: e.userName || 'Sin nombre',
    completed: Number(e.completed),
    score: Math.round(Number(e.avgScore)),
  }));

  // 4. Inventory movements today
  const todayStart = startOfDay(new Date());
  const todayEnd = endOfDay(new Date());

  const inventoryActivityToday = await db
    .select({
      type: inventoryMovements.type,
      count: sql<number>`cast(count(*) as integer)`,
    })
    .from(inventoryMovements)
    .where(
      and(
        gte(inventoryMovements.timestamp, todayStart),
        lte(inventoryMovements.timestamp, todayEnd),
        inventoryBranchCondition,
      ),
    )
    .groupBy(inventoryMovements.type);

  return NextResponse.json({
    activeWorkflows,
    completionRate,
    employeeLeaderboard,
    inventoryActivityToday: inventoryActivityToday.map(m => ({
      type: m.type,
      count: Number(m.count),
    })),
  });
});
