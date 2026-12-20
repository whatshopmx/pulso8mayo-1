import { NextRequest, NextResponse } from 'next/server';
import { EmployeeService } from '@/lib/services/employee-service';
import { assertFunctionalPermission, requireTenantAuth } from '@/lib/api/with-auth';
import { isApiError } from '@/lib/api/error';
import { hasPermission, type Role } from '@/lib/permissions';
import { z } from 'zod';

const createEmployeeSchema = z.object({
  userName: z.string().min(1),
  userEmail: z.string().email(),
  employeeNumber: z.string(),
  position: z.string(),
  department: z.string(),
  hireDate: z.string(),
  companyId: z.string(),
  curp: z.string().optional(),
  rfc: z.string().optional(),
});

export async function POST(request: NextRequest) {
  try {
    const auth = await requireTenantAuth();
    if (!hasPermission(auth.user.role as Role, 'users', 'create')) {
      return NextResponse.json(
        { error: 'No tienes permisos para dar de alta empleados.' },
        { status: 403 }
      );
    }
    assertFunctionalPermission(
      auth.user,
      'employees',
      'create',
      'No tienes permisos para dar de alta empleados.',
    );

    const body = await request.json();
    const validatedData = createEmployeeSchema.parse({
      ...body,
      companyId: auth.tenantId,
    });
    const performedBy = auth.user.id;

    // In a real app, we'd also trigger an invitation email here
    const newEmployee = await EmployeeService.createEmployee(validatedData, performedBy);

    return NextResponse.json({
      success: true,
      data: newEmployee,
      message: 'Employee created successfully'
    }, { status: 201 });
  } catch (error: unknown) {
    if (isApiError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: 'Validation error', details: error.issues }, { status: 422 });
    }
    console.error('Error creating employee:', error);
    const message = error instanceof Error ? error.message : 'Failed to create employee';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
