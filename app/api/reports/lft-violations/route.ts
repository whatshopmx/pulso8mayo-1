import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { isApiError } from '@/lib/api/error';
import { assertBranchOfCompany, resolveBranchScope } from '@/lib/branch-scope';
import type { Role } from '@/lib/permissions';
import { lftViolationDetector, LFTViolationDetector } from '@/lib/reports/lft-violation-reporter';

const LFT_REPORT_READ_ROLES: ReadonlySet<string> = new Set([
    'SUPER_ADMIN',
    'OWNER',
    'ADMIN',
    'GERENTE',
    'SUPERVISOR',
    'READONLY',
]);

/**
 * GET /api/reports/lft-violations
 * Get LFT violations report
 */
export async function GET(req: NextRequest) {
    try {
        const session = await auth.api.getSession({ headers: req.headers });
        if (!session?.user?.id || !session.user.companyId) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const userRole = ((session.user as { role?: string }).role || 'EMPLEADO') as Role;
        if (!LFT_REPORT_READ_ROLES.has(userRole)) {
            return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
        }

        const { searchParams } = new URL(req.url);
        const startDate = searchParams.get('startDate');
        const endDate = searchParams.get('endDate');
        const rawBranchId = searchParams.get('branchId');
        const requestedBranchId = rawBranchId && rawBranchId !== 'all' ? rawBranchId : null;
        const format = searchParams.get('format'); // 'json' or 'csv'

        if (!startDate || !endDate) {
            return NextResponse.json(
                { error: 'startDate and endDate are required' },
                { status: 400 }
            );
        }

        const userBranchId = (session.user as { branchId?: string | null }).branchId ?? null;
        const scope = resolveBranchScope(userRole, userBranchId, requestedBranchId);
        if (scope.kind === 'NONE') {
            return NextResponse.json({
                violations: [],
                summary: {
                    total: 0,
                    bySeverity: { LEVE: 0, GRAVE: 0, MUY_GRAVE: 0 },
                    byType: {},
                },
                filters: { startDate, endDate, branchId: undefined },
            });
        }

        let effectiveBranchId: string | undefined;
        if (scope.kind === 'BRANCH') {
            await assertBranchOfCompany(session.user.companyId, scope.branchId);
            effectiveBranchId = scope.branchId;
        }

        // Detect violations strictly scoped to tenant and branch
        const violations = await lftViolationDetector.detectViolations(
            new Date(startDate),
            new Date(endDate),
            effectiveBranchId,
            session.user.companyId
        );

// Return CSV if requested
    if (format === 'csv') {
      const csvContent = LFTViolationDetector.exportToCSV(violations);
            
            return new NextResponse(csvContent, {
                headers: {
                    'Content-Type': 'text/csv',
                    'Content-Disposition': `attachment; filename="lft-violations-${Date.now()}.csv"`,
                },
            });
        }

        // Return JSON
        return NextResponse.json({
            violations,
            summary: {
                total: violations.length,
                bySeverity: {
                    LEVE: violations.filter(v => v.severity === 'LEVE').length,
                    GRAVE: violations.filter(v => v.severity === 'GRAVE').length,
                    MUY_GRAVE: violations.filter(v => v.severity === 'MUY_GRAVE').length,
                },
                byType: violations.reduce((acc, v) => {
                    acc[v.type] = (acc[v.type] || 0) + 1;
                    return acc;
                }, {} as Record<string, number>),
            },
            filters: {
                startDate,
                endDate,
                branchId: effectiveBranchId,
            },
        });
    } catch (error) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        console.error('Error fetching LFT violations:', error);
        return NextResponse.json(
            { error: 'Internal server error' },
            { status: 500 }
        );
    }
}
