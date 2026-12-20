import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { employeeProfiles, savedSearches } from '@/lib/db/schema';
import { eq, and, ilike, or, sql, asc, desc, count, gte, lte } from 'drizzle-orm';
import { assertFunctionalPermission, withTenantAuth } from '@/lib/api/with-auth';
import { resolveBranchScope } from '@/lib/branch-scope';
import type { Role } from '@/lib/permissions';

const EMPLOYEE_SEARCH_ROLES: ReadonlySet<Role> = new Set([
  'SUPER_ADMIN',
  'OWNER',
  'ADMIN',
  'GERENTE',
  'SUPERVISOR',
  'READONLY',
]);

// GET - Search employees with advanced filters
export const GET = withTenantAuth(async (request: NextRequest, { auth }) => {
    const role = auth.user.role as Role;
    if (!EMPLOYEE_SEARCH_ROLES.has(role)) {
        return NextResponse.json(
            { error: 'No tienes permisos para buscar expedientes de empleados.' },
            { status: 403 }
        );
    }
    assertFunctionalPermission(
        auth.user,
        'employees',
        'read',
        'No tienes permisos para buscar expedientes de empleados.',
    );
    try {
        const searchParams = request.nextUrl.searchParams;
        const search = searchParams.get('search');
        const department = searchParams.get('department');
        const position = searchParams.get('position');
        const status = searchParams.get('status');
        const branchId = searchParams.get('branchId');
        const city = searchParams.get('city');
        const state = searchParams.get('state');
        const hireDateFrom = searchParams.get('hireDateFrom');
        const hireDateTo = searchParams.get('hireDateTo');
        const sortBy = searchParams.get('sortBy') || 'name';
        const sortOrder = searchParams.get('sortOrder') || 'asc';
        const page = parseInt(searchParams.get('page') || '1');
        const limit = parseInt(searchParams.get('limit') || '20');

        const requestedBranchId = branchId && branchId !== 'all' ? branchId : null;
        const scope = resolveBranchScope(role, auth.branchId, requestedBranchId);
        if (scope.kind === 'NONE') {
            return NextResponse.json({
                employees: [],
                pagination: {
                    total: 0,
                    page,
                    limit,
                    totalPages: 0,
                    hasNext: false,
                    hasPrev: false,
                },
                filters: { departments: [] },
            });
        }

        // companyId from session, never from query param
        const companyId = auth.tenantId;

        // Build where conditions
        const conditions = [eq(sql`u."company_id"`, companyId)];

        if (search) {
            const searchCondition = or(
                ilike(employeeProfiles.employeeNumber, `%${search}%`),
                ilike(sql`u.name`, `%${search}%`),
                ilike(employeeProfiles.department, `%${search}%`),
                ilike(employeeProfiles.position, `%${search}%`),
                ilike(employeeProfiles.personalEmail, `%${search}%`)
            );
            if (searchCondition) conditions.push(searchCondition);
        }

        if (department && department !== 'all') {
            conditions.push(eq(employeeProfiles.department, department));
        }

        if (position) {
            conditions.push(ilike(employeeProfiles.position, `%${position}%`));
        }

        if (status && status !== 'all') {
            conditions.push(
                eq(
                    employeeProfiles.employeeStatus,
                    status as typeof employeeProfiles.$inferSelect['employeeStatus']
                )
            );
        }

        if (scope.kind === 'BRANCH') {
            conditions.push(eq(sql`u."branch_id"`, scope.branchId));
        }

        if (city) {
            conditions.push(ilike(employeeProfiles.city, `%${city}%`));
        }

        if (state) {
            conditions.push(eq(employeeProfiles.state, state));
        }

        if (hireDateFrom) {
            conditions.push(gte(employeeProfiles.hireDate, new Date(hireDateFrom)));
        }

        if (hireDateTo) {
            conditions.push(lte(employeeProfiles.hireDate, new Date(hireDateTo)));
        }

        // Get total count
        const totalResult = await db
            .select({ count: count() })
            .from(employeeProfiles)
            .leftJoin(sql`users u`, eq(employeeProfiles.userId, sql`u.id`))
            .where(and(...conditions));

        const total = totalResult[0].count;
        const totalPages = Math.ceil(total / limit);
        const offset = (page - 1) * limit;

    // Build order by - use employeeProfiles columns for sorting
    const validSortColumns = {
      userId: employeeProfiles.userId,
      employeeNumber: employeeProfiles.employeeNumber,
      department: employeeProfiles.department,
      position: employeeProfiles.position,
      hireDate: employeeProfiles.hireDate,
      createdAt: employeeProfiles.createdAt,
    } as const;
    const sortColumn =
      validSortColumns[sortBy as keyof typeof validSortColumns] || employeeProfiles.userId;
    const orderBy = sortOrder === 'desc' ? desc(sortColumn) : asc(sortColumn);

    // Fetch employees
    const employees = await db
      .select({
        id: employeeProfiles.id,
        userId: employeeProfiles.userId,
        employeeNumber: employeeProfiles.employeeNumber,
        name: sql<string>`u.name`,
        email: sql<string>`u.email`,
        image: sql<string>`u.image`,
        department: employeeProfiles.department,
        position: employeeProfiles.position,
        employeeStatus: employeeProfiles.employeeStatus,
        hireDate: employeeProfiles.hireDate,
        branchId: sql<string>`u.branch_id`,
        city: employeeProfiles.city,
        state: employeeProfiles.state,
        profilePhotoUrl: employeeProfiles.profilePhotoUrl,
      })
      .from(employeeProfiles)
      .leftJoin(sql`users u`, eq(employeeProfiles.userId, sql`u.id`))
            .where(and(...conditions))
            .orderBy(orderBy)
            .limit(limit)
            .offset(offset);

        // Get unique departments for filter
        const departments = await db
            .select({ department: employeeProfiles.department })
            .from(employeeProfiles)
            .leftJoin(sql`users u`, eq(employeeProfiles.userId, sql`u.id`))
            .where(eq(sql`u."company_id"`, companyId))
            .groupBy(employeeProfiles.department);

        return NextResponse.json({
            employees,
            pagination: {
                total,
                page,
                limit,
                totalPages,
                hasNext: page < totalPages,
                hasPrev: page > 1,
            },
            filters: {
                departments: departments.map(d => d.department).filter(Boolean),
            },
        });
    } catch (error) {
        console.error('Error searching employees:', error);
        return NextResponse.json(
            { error: 'Failed to search employees' },
            { status: 500 }
        );
    }
});

// POST - Save a search
export const POST = withTenantAuth(async (request: NextRequest, { auth }) => {
    const role = auth.user.role as Role;
    if (!EMPLOYEE_SEARCH_ROLES.has(role)) {
        return NextResponse.json(
            { error: 'No tienes permisos para guardar búsquedas de empleados.' },
            { status: 403 }
        );
    }
    assertFunctionalPermission(
        auth.user,
        'employees',
        'read',
        'No tienes permisos para guardar búsquedas de empleados.',
    );
    try {
        const body = await request.json();
        const { name, description, searchCriteria, entityType } = body;

        if (!name || !searchCriteria) {
            return NextResponse.json(
                { error: 'Missing required fields' },
                { status: 400 }
            );
        }

        const saved = await db.insert(savedSearches).values({
            userId: auth.user.id,
            companyId: auth.tenantId,
            name,
            description,
            searchCriteria,
            entityType: entityType || 'EMPLOYEE',
        }).returning();

        return NextResponse.json({ savedSearch: saved[0] });
    } catch (error) {
        console.error('Error saving search:', error);
        return NextResponse.json(
            { error: 'Failed to save search' },
            { status: 500 }
        );
    }
});

// DELETE - Delete a saved search
export const DELETE = withTenantAuth(async (request: NextRequest, { auth }) => {
    const role = auth.user.role as Role;
    if (!EMPLOYEE_SEARCH_ROLES.has(role)) {
        return NextResponse.json(
            { error: 'No tienes permisos para eliminar búsquedas de empleados.' },
            { status: 403 }
        );
    }
    assertFunctionalPermission(
        auth.user,
        'employees',
        'read',
        'No tienes permisos para eliminar búsquedas de empleados.',
    );
    try {
        const searchParams = request.nextUrl.searchParams;
        const searchId = searchParams.get('id');

        if (!searchId) {
            return NextResponse.json(
                { error: 'id is required' },
                { status: 400 }
            );
        }

        // Only delete if owned by the authenticated user within the same tenant
        await db
            .delete(savedSearches)
            .where(
                and(
                    eq(savedSearches.id, searchId),
                    eq(savedSearches.userId, auth.user.id),
                    eq(savedSearches.companyId, auth.tenantId)
                )
            );

        return NextResponse.json({ success: true });
    } catch (error) {
        console.error('Error deleting saved search:', error);
        return NextResponse.json(
            { error: 'Failed to delete saved search' },
            { status: 500 }
        );
    }
});
