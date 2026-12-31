require('dotenv').config({ quiet: true });

const bcrypt = require('bcrypt');
const { PrismaPg } = require('@prisma/adapter-pg');
const { PrismaClient } = require('../../src/generated/prisma');
const {
  DEFAULT_COMPANY_CODE,
  DEFAULT_TIMEZONE,
  DEFAULT_LEAVE_TYPES,
} = require('../../src/modules/companies/constants/companies.constants');
const { defaultCompanySettings } = require('../../src/modules/settings/constants/settings.constants');

const SYSTEM_ROLES = [
  {
    name: 'Platform Administrator',
    code: 'PLATFORM_ADMIN',
    description: 'Creates and manages companies',
  },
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
    name: 'Team Lead',
    code: 'TEAM_LEAD',
    description: 'Leads project work and assigns project members. Does not approve leave or attendance',
  },
  {
    name: 'Employee',
    code: 'EMPLOYEE',
    description: 'Self-service access',
  },
];

async function upsertUser(prisma, { email, companyId, data, update }) {
  const existing = await prisma.user.findFirst({
    where: companyId ? { companyId, email } : { companyId: null, email },
  });

  if (existing) {
    return prisma.user.update({ where: { id: existing.id }, data: update });
  }

  return prisma.user.create({ data: { email, companyId, ...data } });
}

async function main() {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is required to seed the database');
  }

  const isProduction = process.env.NODE_ENV === 'production';

  // The development default is documented publicly, so it must never reach production.
  if (isProduction && !process.env.ADMIN_PASSWORD) {
    throw new Error('ADMIN_PASSWORD is required to seed a production database');
  }
  if (isProduction && !process.env.PLATFORM_ADMIN_PASSWORD) {
    throw new Error('PLATFORM_ADMIN_PASSWORD is required to seed a production database');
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

    const company = await prisma.company.upsert({
      where: { code: DEFAULT_COMPANY_CODE },
      update: {
        name: 'Team Centro',
        timezone: DEFAULT_TIMEZONE,
        isActive: true,
      },
      create: {
        name: 'Team Centro',
        code: DEFAULT_COMPANY_CODE,
        timezone: DEFAULT_TIMEZONE,
        isActive: true,
      },
    });

    const adminRole = await prisma.role.findUnique({ where: { code: 'ADMIN' } });
    const platformRole = await prisma.role.findUnique({ where: { code: 'PLATFORM_ADMIN' } });
    const adminEmail = (process.env.ADMIN_EMAIL || 'admin@teamcentro.local').toLowerCase();
    const adminPassword = process.env.ADMIN_PASSWORD || 'Admin@12345';
    const platformEmail = (process.env.PLATFORM_ADMIN_EMAIL || 'platform@teamcentro.local').toLowerCase();
    const platformPassword = process.env.PLATFORM_ADMIN_PASSWORD || 'Platform@12345';

    await upsertUser(prisma, {
      email: adminEmail,
      companyId: company.id,
      update: {
        firstName: 'System',
        lastName: 'Admin',
        roleId: adminRole.id,
        isActive: true,
        companyId: company.id,
      },
      data: {
        passwordHash: await bcrypt.hash(adminPassword, 12),
        firstName: 'System',
        lastName: 'Admin',
        roleId: adminRole.id,
        isActive: true,
        mustChangePassword: isProduction,
      },
    });

    await upsertUser(prisma, {
      email: platformEmail,
      companyId: null,
      update: {
        firstName: 'Platform',
        lastName: 'Admin',
        roleId: platformRole.id,
        isActive: true,
        companyId: null,
      },
      data: {
        passwordHash: await bcrypt.hash(platformPassword, 12),
        firstName: 'Platform',
        lastName: 'Admin',
        roleId: platformRole.id,
        isActive: true,
        mustChangePassword: isProduction,
      },
    });

    await prisma.companySetting.upsert({
      where: { companyId: company.id },
      update: {},
      create: { companyId: company.id, ...defaultCompanySettings() },
    });

    for (const leaveType of DEFAULT_LEAVE_TYPES) {
      await prisma.leaveType.upsert({
        where: { companyId_code: { companyId: company.id, code: leaveType.code } },
        update: {
          name: leaveType.name,
          description: leaveType.description,
          isPaid: leaveType.isPaid,
          allowHalfDay: leaveType.allowHalfDay,
          allowShortLeave: leaveType.allowShortLeave,
          allowHourlyLeave: leaveType.allowHourlyLeave,
          isActive: true,
        },
        create: { ...leaveType, companyId: company.id },
      });
    }

    console.log(`Seeded ${SYSTEM_ROLES.length} system roles`);
    console.log(`Seeded company ${company.code}`);
    console.log(`Seeded ${DEFAULT_LEAVE_TYPES.length} leave types`);
    console.log(`Seeded company settings for ${company.code}`);
    console.log(`Seeded admin user ${adminEmail}`);
    console.log(`Seeded platform admin ${platformEmail}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
