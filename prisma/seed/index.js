require('dotenv').config({ quiet: true });

const bcrypt = require('bcrypt');
const { PrismaPg } = require('@prisma/adapter-pg');
const { PrismaClient } = require('../../src/generated/prisma');

const LEAVE_TYPES = [
  { name: 'Casual Leave', code: 'CL', description: 'Short personal leave', isPaid: true, allowHalfDay: true },
  { name: 'Sick Leave', code: 'SL', description: 'Leave for illness', isPaid: true, allowHalfDay: true },
  { name: 'Earned Leave', code: 'EL', description: 'Planned earned leave', isPaid: true, allowHalfDay: true },
  { name: 'Leave Without Pay', code: 'LWP', description: 'Unpaid leave', isPaid: false, allowHalfDay: true },
];

const SYSTEM_ROLES = [
  {
    name: 'Administrator',
    code: 'ADMIN',
    description: 'Full system access',
  },
  {
    name: 'Human Resources',
    code: 'HR',
    description: 'HR operations, employees, and attendance',
  },
  {
    name: 'Manager',
    code: 'MANAGER',
    description: 'Team approvals and reporting',
  },
  {
    name: 'Employee',
    code: 'EMPLOYEE',
    description: 'Self-service access',
  },
];

async function main() {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is required to seed the database');
  }

  const isProduction = process.env.NODE_ENV === 'production';

  // The development default is documented publicly, so it must never reach production.
  if (isProduction && !process.env.ADMIN_PASSWORD) {
    throw new Error('ADMIN_PASSWORD is required to seed a production database');
  }

  const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
  const prisma = new PrismaClient({ adapter });

  try {
    for (const role of SYSTEM_ROLES) {
      await prisma.role.upsert({
        where: { code: role.code },
        update: {
          name: role.name,
          description: role.description,
          isSystem: true,
          isActive: true,
        },
        create: {
          ...role,
          isSystem: true,
          isActive: true,
        },
      });
    }

    const adminRole = await prisma.role.findUnique({ where: { code: 'ADMIN' } });
    const adminEmail = (process.env.ADMIN_EMAIL || 'admin@teamcentro.local').toLowerCase();
    const adminPassword = process.env.ADMIN_PASSWORD || 'Admin@12345';
    const passwordHash = await bcrypt.hash(adminPassword, 12);

    await prisma.user.upsert({
      where: { email: adminEmail },
      update: {
        firstName: 'System',
        lastName: 'Admin',
        roleId: adminRole.id,
        isActive: true,
      },
      create: {
        email: adminEmail,
        passwordHash,
        firstName: 'System',
        lastName: 'Admin',
        roleId: adminRole.id,
        isActive: true,
        mustChangePassword: isProduction,
      },
    });

    for (const leaveType of LEAVE_TYPES) {
      await prisma.leaveType.upsert({
        where: { code: leaveType.code },
        update: {
          name: leaveType.name,
          description: leaveType.description,
          isPaid: leaveType.isPaid,
          allowHalfDay: leaveType.allowHalfDay,
          isActive: true,
        },
        create: leaveType,
      });
    }

    console.log(`Seeded ${SYSTEM_ROLES.length} system roles`);
    console.log(`Seeded ${LEAVE_TYPES.length} leave types`);
    console.log(`Seeded admin user ${adminEmail}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
